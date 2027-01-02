// The program: title and menus, tools, the globe, the map beside the 3D land, panels, start page, settings.
import { start, ask, full, land } from './engine.js';
import { L, setLanguage, lang, nameOf, num, problem, setUnits, length, height, area, volume, spot, wind } from './i18n.js';
import { icon } from './icons.js';
import { Progress, small as smallBar } from './progress.js';
import { esc, $, button, showMenu, closeMenu, dialog, dialogOpen, keepIt, say, notice } from './ui.js';
import { THEMES, CUSTOM, applyTheme, applyFont, resolveTheme, themeName, nextThemeId } from './themes.js';
import { switchFlag } from './flags.js';
import { TOOLS, LOOK, keyOf } from './tools.js';
import { load, save, settings, addSource } from './settings.js';
import * as panels from './panels.js';
import * as studies from './studies.js';
import * as files from './files.js';
import * as time from './time.js';
import * as net from './net.js';
import { watchNumbers } from './numbers.js';
import { Keepsake, last, drop, remember } from './keepsake.js';
import { Map2D, bounds, fromMap, placer } from './map2d.js';
import { Globe, sunAt } from './globe.js';
import { View3D } from './view3d.js';
import { Scene, LOOKS, liftFor } from './scene.js';
import { PLACES } from './places.js';
import { Tutorial, lessons } from './tutorial.js';
import { printView } from './sheets.js';
import * as home from './home.js';
import * as earth from './earth.js';
import * as context from './context.js';
import * as desk from './desktop.js';

const VERSION = '1.0.0';
const FORMAT = 1;
const root = $('#app');
const COLORS = { mark: '#e0362c', line: '#e8820c', area: '#2f8f4a', cut: '#c9437f', sight: '#5560d8', way: '#1a8fc4' };
/** What a document lists, by the kind of the thing. */
const LISTS = { mark: 'marks', shape: 'shapes', way: 'ways', view: 'views' };
const stop = (e) => e?.name === 'AbortError';
const stamp = () => Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);

class App {
  constructor() {
    this.s = load();
    this.version = VERSION;
    this.view = 'start';
    this.left = 'places';
    this.bottom = 'sun';
    this.tool = 'select';
    this.saved = true;
    Object.assign(this, { past: [], next: [], far: {}, results: {}, log: [], mineHeights: [], draft: null, sel: null, spot: null, country: null, section: null, heat: null, seen: null, stale: true, failures: 0 });
    this.tutorial = new Tutorial(this);
  }
  fail(e) { if (stop(e)) return; this.note('error', problem(e)); say(problem(e), true); }
  note(kind, text, e) {
    const more = e ? ` ${problem(e)}` : '';
    this.log.unshift({ kind, text: `${text}${more}`, time: new Date().toLocaleTimeString('en-GB', { hour12: false }) });
    this.log.length = Math.min(this.log.length, 200);
    if (this.bottom === 'log' && this.s.bottom) this.lower(); else $('[data-act=log]')?.classList.add(kind === 'error' || kind === 'warning' ? 'news' : 'quiet');
  }
  keep(patch) { Object.assign(this.s, patch); save(this.s); }
  theme() {
    const t = resolveTheme(this.s.theme, matchMedia('(prefers-color-scheme: dark)').matches, null);
    applyTheme(t);
    applyFont(this.s);
    this.colours = t;
    for (const v of [this.v3, this.flat, this.globe]) if (v) { v.ink = null; v.draw(); }
  }
  mine() { this.sources = [...this.catalog, ...this.s.own]; if (this.doc) { this.flat?.setSources(this.layers()); this.globe?.setSource(this.worn()); this.leftPanel(); } }
  source(id) { return this.sources.find((x) => x.id === id) ?? (['vector', 'buildings', 'things'].includes(id) ? null : this.sources.find((x) => x.kind === 'map')); }
  /** What the globe wears: the map, and a finer one where its own detail ends. */
  worn() { return earth.deep(this, this.doc.map, { atlas: false }); }
  layers() { return [this.source(this.doc.map), ...this.doc.overlays.map((o) => this.source(o))].filter(Boolean); }
  keyFor(s) { return s?.key ? this.s.service[s.key] ?? '' : ''; }
  web(url) { if (desk.desktop) desk.invoke('open_link', { url }).catch((e) => this.fail(e)); else window.open(url, '_blank', 'noopener'); }

  /** Settings that were just saved take effect. */
  applied(tongue) {
    setUnits(this.s.units);
    this.mine();
    this.theme();
    home.dressSite(this);
    notice(this.s.notice);
    if (desk.desktop) desk.invoke('store_limit', { megabytes: this.s.store });
    if (tongue) { setLanguage(this.s.language); this.relabel(); return; }
    if (this.view === 'start') { this.home(); return; }
    this.dress(); this.parts();
    desk.fitWindow();
    this.tutorial.changed();
    if (this.scene?.land && this.madeWith !== this.s.detail) this.again();
  }

  async boot() {
    setLanguage(this.s.language);
    setUnits(this.s.units);
    this.theme();
    await start();
    this.catalog = ask('catalog');
    this.sources = [...this.catalog, ...this.s.own];
    this.doc = this.fresh();
    this.autoZone = ask('zone', { lon: this.doc.region.lon, lat: this.doc.region.lat });
    notice(this.s.notice);
    this.sunny();
    this.frame();
    this.wire();
    panels.wire(this);
    home.wire(this);
    watchNumbers();
    window.__app = this;
    this.home();
    this.keepsake = new Keepsake(this);
    if (desk.desktop) desk.invoke('store_limit', { megabytes: this.s.store });
    await desk.start(this);
    if (this.view === 'start') await this.begin();
    if (this.view === 'start' && this.s.tutorial && !this.s.tutorialDone && !window.__MYWORLD_NO_WELCOME__) this.welcome();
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

  // ───────────── the document

  fresh(more = {}) {
    const [lon, lat] = lang() === 'ko' ? [127.5, 36.4] : [7.66, 45.985];
    const side = this.s.size * 1000;
    const zone = ask('zone', { lon: more.region?.lon ?? lon, lat: more.region?.lat ?? lat });
    return { name: L('세계', 'The world'), region: { lon, lat, w: side, h: side }, map: this.s.map, overlays: [], height: this.s.height, date: time.today(zone), minutes: this.s.clock === 'now' ? Math.round(time.minutesOf(zone, Date.now())) : 900, zone: '', camera: null, marks: [], shapes: [], ways: [], views: [], picked: Boolean(more.region), ...more, look: { ...LOOKS, ...more.look } };
  }
  zone() { return this.doc.zone || this.autoZone; }
  now() { return time.moment(this.zone(), this.doc.date, this.doc.minutes); }
  textOf() { return JSON.stringify({ format: 'myworld', version: FORMAT, ...this.doc, camera: this.v3?.land && !this.stale ? { ...this.v3.camera } : this.doc.camera }); }
  busy() { return !this.saved || this.opened1; }

  /** Runs a change; everything that hangs on it follows. */
  change(fn, { undo = true } = {}) {
    const was = JSON.stringify(this.doc);
    fn(this.doc);
    if (JSON.stringify(this.doc) === was) return;
    if (undo) { this.past.push(was); if (this.past.length > 100) this.past.shift(); this.next = []; }
    this.saved = false;
    this.follow(JSON.parse(was));
  }
  step(back) {
    const [from, to] = back ? [this.past, this.next] : [this.next, this.past];
    if (!from.length) return;
    const was = this.doc;
    to.push(JSON.stringify(was));
    this.doc = { ...JSON.parse(from.pop()), date: was.date, minutes: was.minutes };
    this.saved = false;
    this.follow(was);
  }
  follow(was) {
    const d = this.doc; const other = (k) => JSON.stringify(was[k]) !== JSON.stringify(d[k]);
    if (this.sel && !this.chosen()) this.sel = null;
    // An area that was changed is an area that was chosen.
    if (other('region') && !other('picked')) d.picked = true;
    this.flat.area = this.globe.area = d.picked ? { ...d.region } : null;
    const moved = other('region') || other('height') || other('picked');
    if (moved) this.moved();
    if (other('map') || other('overlays')) { this.flat.setSources(this.layers()); this.globe.setSource(this.worn()); this.credits(); if (!moved && !this.stale) this.cover(); }
    if (other('zone') || other('date') || other('minutes')) this.sunny();
    if (other('look')) {
      this.dress();
      const on = (k) => d.look[k] && !was.look[k];
      if (!moved && !this.stale && (on('town') && !this.scene.houses || was.look.town !== d.look.town && this.scene.houses || was.look.things !== d.look.things || on('names') && !this.scene.rawNames?.length)) this.towns();
      if (d.look.mode === 'heat' && !this.heat && !this.stale) this.hours();
    }
    if (other('shapes') || other('ways') || other('marks')) { for (const s of [...d.shapes, ...d.ways]) { const o = [...was.shapes, ...was.ways].find((x) => x.id === s.id); if (!o || ['points', 'eye', 'reach', 'level'].some((k) => JSON.stringify(o[k]) !== JSON.stringify(s[k]))) this.measure(s); } }
    this.show2(); this.bar(); this.leftPanel(); this.rightPanel(); this.lower(); this.status(); this.arrange();
    this.tutorial.changed();
  }
  /** The area is another one: the land no longer fits it. */
  moved() {
    const { region } = this.doc;
    this.autoZone = ask('zone', { lon: region.lon, lat: region.lat });
    this.stale = true;
    this.spot = null;
    this.doc.camera = null;
    this.sunny();
    clearTimeout(this.soon);
    if (this.s.auto) this.soon = setTimeout(() => this.make(), 500);
  }
  /** A new area from a drag, or around a place. Heights are raised where wide land would look flat, unless someone set them. */
  setArea(r, name) {
    const side = (v) => Math.round(v); const made = { lon: Number(r.lon.toFixed(6)), lat: Number(r.lat.toFixed(6)), w: side(r.w), h: side(r.h) };
    const own = this.doc.picked && this.doc.look.up !== liftFor(this.doc.region);
    this.change((d) => { d.region = made; d.picked = true; if (!own) d.look.up = liftFor(made); if (name) d.name = name; });
    if (this.view === 'globe' || this.view === 'map') { this.spot = null; this.show('split'); }
    this.flat.show(made.lon, made.lat, Math.max(made.w, made.h));
  }
  /** How wide an area fits what is seen now, in metres. */
  sideNow() { const v = this.view === 'globe' ? this.globe : this.flat; const w = v?.w ? Math.min(v.w, v.h) / v.scale() * 0.3 : this.s.size * 1000; return Math.min(300000, Math.max(3000, Number(w.toPrecision(2)))); }
  /** The area around a place, in 3D. */
  here(p) { const at = p ?? this.spot ?? this.globe.camera; const w = this.sideNow(); this.setArea({ lon: at.lon, lat: at.lat, w, h: w }); }
  chosen() { const { sel, doc } = this; if (!sel) return null; return doc[LISTS[sel.kind]].find((x) => x.id === sel.id) ?? null; }

  // ───────────── making the land

  /** The pictures, and the heights they stand on. */
  async make() {
    clearTimeout(this.soon);
    if (!this.doc.picked || !this.threeD()) return;
    const from = performance.now();
    this.making = true; this.madeWith = this.s.detail;
    const same = this.madeOf === JSON.stringify(this.doc.region);
    Object.assign(this, { heat: null, seen: null });
    try {
      const ok = await this.scene.make(this.doc, { detail: this.s.detail, keep: same && Boolean(this.v3.land) });
      if (ok) { this.making = false; this.note('good', L(`‘${this.doc.name}’ 3D 완성 (${num((performance.now() - from) / 1000, 1)}초)`, `${this.doc.name} is ready in 3D (${num((performance.now() - from) / 1000, 1)} s)`)); this.finished3d?.(); }
    } catch (e) { this.making = false; this.fail(e); this.progress(1, ''); }
  }
  again() { this.stale = true; this.make(); }
  async cover() { try { await this.scene.cover(this.doc, this.scene.pixelsOf(this.s.detail)); } catch (e) { this.fail(e); } finally { this.progress(1, ''); } }
  async towns() { try { await this.scene.town(this.doc); } catch (e) { this.fail(e); } this.rightPanel(); }
  landed() {
    this.stale = false;
    this.madeOf = JSON.stringify(this.doc.region);
    if (this.doc.camera) this.v3.home(this.doc.camera);
    this.v3.painter.heat(null, null);
    this.v3.land.seen = false;
    this.dress(); this.show2(); this.rightPanel(); this.bar();
    this.contours();
    this.heights();
    for (const s of [...this.doc.shapes, ...this.doc.ways]) this.measure(s);
    if (this.doc.look.mode === 'heat') this.hours();
    this.tutorial.changed();
  }
  /** Heights of the marks, for their feet in 3D. */
  heights() { const r = this.scene?.land; if (!r || this.stale) return; for (const m of this.doc.marks) { const [x, y] = this.xy([m.lon, m.lat]); if (this.v3.inside(x, y)) m.z = Math.round(this.v3.heightAt(x, y) * 10) / 10; } }
  async contours() {
    const o = this.doc.look;
    if (!o.contours || this.stale) { this.flat.contours = null; this.flat.draw(); return; }
    const step = o.step || this.scene.land.step;
    try { const r = await land('contours', { step, skip: this.scene.land.nx > 600 ? 2 : 1 }); this.flat.contours = { head: r.ok, data: r.floats(), step }; this.flat.contourArea = this.scene.land.region; this.flat.draw(); } catch (e) { this.fail(e); }
  }
  threeD() {
    if (!this.v3) {
      try {
        this.v3 = new View3D($('#three'), { ...this.doc.look }, { pick: (p, e) => this.press(p && this.lonlat(p), e, 'three'), menu: (p, e) => this.placeMenu(p && this.lonlat(p), e, 'three'), bar: (at) => this.keep({ scaleAt3: at }) ?? this.dress(), hover: (p) => this.hover(p && { ...this.lonlat(p), z: p.z }, true), busy: () => this.tool !== 'select', moved: () => this.ratio(), again: () => this.again() });
      } catch (e) {
        $('#three').innerHTML = `<div class="nothing">${icon('problems')}<p>${L('이 컴퓨터에서 3D 그래픽(WebGL 2)을 쓸 수 없어 지도만 보여 줍니다.', '3D graphics (WebGL 2) cannot be used on this computer, so only the map is shown.')}</p></div>`;
        console.warn(e); return null;
      }
      this.scene = new Scene(this.v3, { progress: (...a) => this.progress(...a), making: () => this.making, log: (...a) => this.note(...a), source: (id) => this.source(id), key: (s) => this.keyFor(s), landed: () => this.landed(), built: () => { this.heights(); this.rightPanel(); }, shaded: () => this.relief() });
      this.dress();
      this.sunny();
    }
    return this.v3;
  }
  relief() { clearTimeout(this.late); this.late = setTimeout(() => { if (this.stale || !this.scene?.land?.slopes) return; this.flat.shade = this.s.shade2 && this.doc.look.shadows ? this.scene.relief() : null; this.flat.draw(); }, 60); }
  progress(share, words, more = {}) { this.work ??= new Progress(() => $('#views')); this.work.tell(share, words, { title: L('3D 만드는 중', 'Making it 3D'), ...more }); }

  // ───────────── places on the land

  /** What stands there: the country, the nearest town, and with land in 3D its height and light. */
  xy(p) { return placer(this.scene?.land?.region ?? this.doc.region).xy(p[0], p[1]); }
  lonlat(p) { const [lon, lat] = placer(this.scene.land.region).lonlat(p.x, p.y); return { lon, lat }; }
  async look(p) {
    this.spot = { ...p, town: ask('near', { ...p, most: 1 })[0] };
    this.nation(ask('country', { lon: p.lon, lat: p.lat }));
    this.show2(); this.rightPanel(); this.tutorial.changed();
    if (this.stale) return;
    const r = (await land('at', p)).ok;
    if (this.spot?.lon !== p.lon || !r) return;
    const { nx, ny } = this.scene.land; const [u, v] = [Math.round((r.x / this.scene.land.w + 0.5) * (nx - 1)), Math.round((0.5 - r.y / this.scene.land.h) * (ny - 1))];
    const dark = this.scene.dark?.[v * nx + u] > 0.05;
    Object.assign(this.spot, r, { sun: this.sun.altitude < 0 ? L('밤', 'Night') : dark ? L('그늘', 'In shade') : L('햇빛', 'In the sun') });
    if (this.heat && this.doc.look.mode === 'heat') this.spot.sun += ` · ${num(this.heat.data[v * nx + u], 1)} ${L('시간', 'h')}`;
    this.rightPanel();
  }
  /** The chosen country, outlined on the globe and on the map; null: none. */
  nation(c) {
    if (this.country?.id === c?.id) return;
    this.country = c; this.globe.country = c ? c.id : null;
    if (c) { const r = full('atlas-lines', { country: c.id }); this.flat.outline = { ok: r.ok, points: r.floats().slice() }; } else this.flat.outline = null;
    this.globe.draw(); this.flat.draw();
  }
  /** Shows a whole country. */
  showNation(c = this.country) {
    if (!c) return;
    const [w, s, e, n] = c.bounds; const wide = Math.max((n - s) * 111320, (e - w) * 111320 * Math.cos((n + s) / 2 * Math.PI / 180), 20000); const at = [((w + e) / 2 + 540) % 360 - 180, (s + n) / 2];
    if (this.view === '3d' || this.view === 'split') this.show('globe');
    if (this.view === 'globe') this.globe.show(...at, wide * 1.1); else this.flat.show(...at, Math.min(3e7, wide));
  }
  /** What lies over land the user can take: marks, measures and tracks. */
  hit(e, on) {
    const r = e.target.getBoundingClientRect(); const p = [e.clientX - r.left, e.clientY - r.top];
    const at = (q) => { if (on === 'globe') return this.globe.toScreen(q[0], q[1]); if (on === 'flat') return this.flat.toScreen(q[0], q[1]); const [x, y] = this.xy(q); return this.v3.inside(x, y) ? this.v3.place(x, y, this.v3.heightAt(x, y)) : null; };
    const far = (a, b) => { const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2; const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)) : 0; return Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]); };
    for (const m of this.doc.marks) { const q = at([m.lon, m.lat]); if (q && (Math.hypot(q[0] - p[0], q[1] - p[1]) < 9 || Math.hypot(q[0] - p[0], q[1] - (on === 'three' ? 40 : 13) - p[1]) < 12)) return { kind: 'mark', id: m.id }; }
    for (const [kind, list] of [['shape', this.doc.shapes], ['way', this.doc.ways]]) for (const s of list) { const q = s.points.map(at); const n = q.length; if (n === 1 && q[0] && Math.hypot(q[0][0] - p[0], q[0][1] - p[1]) < 10) return { kind, id: s.id }; for (let i = 0; i + 1 < n + (s.kind === 'area' ? 1 : 0); i++) { const b = q[(i + 1) % n]; if (q[i] && b && far(q[i], b) < 7) return { kind, id: s.id }; } }
    return null;
  }
  press(p, e, on) {
    if (!p) { if (this.tool === 'select') { this.spot = null; this.nation(null); this.pick(null); } return; }
    const t = this.tool;
    if (t === 'select') { const h = this.hit(e, on); this.pick(h); if (!h) this.look(p); return; }
    if (t === 'area-new') { if (on === 'three') say(L('영역은 지구본이나 지도에서 끌어서 그립니다.', 'Draw the area by dragging on the globe or the map.')); else this.here(p); this.setTool('select'); return; }
    if (t === 'mark') { const m = { id: stamp(), name: L(`표식 ${this.doc.marks.length + 1}`, `Mark ${this.doc.marks.length + 1}`), lon: p.lon, lat: p.lat, color: COLORS.mark }; this.change((d) => d.marks.push(m)); this.heights(); this.pick({ kind: 'mark', id: m.id }); return; }
    if (t === 'sight') { this.addShape('sight', [[p.lon, p.lat]], { eye: 1.7, reach: 20 }); return; }
    const d = this.draft ??= { kind: t, points: [], on };
    const q = d.points.at(-1);
    if (q && this.near(q, p, on)) { this.finish(); return; }
    d.points.push([p.lon, p.lat]);
    if (t === 'cut' && d.points.length === 2) this.finish(); else this.show2();
  }
  near(a, p, on) { const s = on === 'globe' ? this.globe : this.flat; const [u, v] = on !== 'three' ? [s.toScreen(a[0], a[1]) ?? [0, 0], s.toScreen(p.lon, p.lat) ?? [0, 0]] : [a, [p.lon, p.lat]].map((q) => { const [x, y] = this.xy(q); return this.v3.place(x, y, this.v3.heightAt(x, y)) ?? [0, 0]; }); return Math.hypot(u[0] - v[0], u[1] - v[1]) < 7; }
  finish() {
    const d = this.draft; this.draft = null;
    if (!d) return;
    if (d.points.length < (d.kind === 'area' ? 3 : 2)) { this.show2(); return; }
    this.addShape(d.kind, d.points);
  }
  addShape(kind, points, more = {}) {
    const n = this.doc.shapes.filter((x) => x.kind === kind).length + 1;
    const [, ko, en] = panels.KINDS[kind];
    const m = { id: stamp(), kind, points, name: `${L(ko, en)} ${n}`, color: COLORS[kind], ...more };
    this.change((d) => d.shapes.push(m));
    this.pick({ kind: 'shape', id: m.id });
    if (kind === 'cut') this.open('cut');
    else if (kind !== 'sight' && this.bottom !== 'cut') this.open('measures');
  }
  pick(sel) {
    this.sel = sel; if (sel) this.spot = null;
    const it = this.chosen();
    this.section = it && ['line', 'cut', undefined].includes(it.kind) && this.sel.kind !== 'mark' && this.results[it.id]?.data ? this.results[it.id] && { sum: this.results[it.id], data: this.results[it.id].data, way: this.results[it.id].way } : sel && sel.kind !== 'mark' ? null : this.section;
    this.sight();
    this.show2(); this.leftPanel(); this.rightPanel(); this.lower();
    this.tutorial.changed();
  }
  /** What a chosen viewpoint sees is lit, the rest lies in the dark. */
  sight() {
    const it = this.chosen(); const r = it?.kind === 'sight' ? this.results[it.id]?.seen : null;
    if (this.seen === (r ?? null) || !this.v3?.land) return;
    this.seen = r ?? null; this.v3.land.seen = Boolean(r);
    this.v3.painter.heat(this.heat?.data, this.seen); this.v3.draw();
  }
  async measure(s) {
    if (this.stale || !this.scene?.land) return;
    const points = s.points;
    try {
      if (s.kind === 'area') this.results[s.id] = (await land('field', { points, ...(s.level === undefined ? {} : { level: s.level }) })).ok;
      else if (s.kind === 'sight') {
        if (!this.scene.land || !this.v3.inside(...this.xy(points[0]))) { delete this.results[s.id]; return; }
        const r = await land('view', { lon: points[0][0], lat: points[0][1], eye: s.eye, reach: s.reach * 1000 }, undefined, (k) => { if (!this.making) this.progress(k, L('보이는 범위를 재는 중', 'Working out what is seen'), { title: L('보이는 범위', 'What is seen') }); }); if (!this.making) this.progress(1, ''); this.results[s.id] = { ...r.ok, seen: r.bytes };
      } else { const r = await land('profile', { points, n: 600 }); this.results[s.id] = { ...r.ok.sum, way: r.ok.way, data: r.floats().slice() }; }
    } catch (e) { this.fail(e); return; }
    if (this.sel?.id === s.id) this.pick(this.sel); else { this.show2(); this.lower(); }
  }
  factsOf(it, r) {
    if (it.kind === 'area') return [['area', L('지도 위 면적', 'Area on the map'), area(r.area)], ['terrain', L('땅 위 면적', 'On the ground'), r.surface === undefined ? '–' : area(r.surface)], ['length', L('둘레', 'Around'), length(r.round)], ['slope', L('평균 경사', 'Mean slope'), `${num(r.slope ?? 0, 1)}°`], ['up', L('깎는 양', 'To cut'), volume(r.cut ?? 0)], ['down', L('채우는 양', 'To fill'), volume(r.fill ?? 0)]];
    if (it.kind === 'sight') return [['eye', L('보이는 비율', 'In sight'), `${num(r.share * 100, 1)}%`], ['area', L('보이는 넓이', 'Land in sight'), area(r.area)]];
    return [['length', L('지도 거리', 'On the map'), length(r.length)], ['terrain', L('땅 위 거리', 'On the ground'), length(r.surface)], ['sunrise', L('오르막 합', 'Up'), height(r.up)], ['sunset', L('내리막 합', 'Down'), height(r.down)], ['slope', L('최대 경사', 'Steepest'), `${num(r.steep, 1)}°`], ['compass', L('방향', 'Bearing'), `${wind(r.bearing)} ${num(r.bearing)}°`]];
  }
  textFor(s) { const r = this.results[s.id]; return !r ? '' : s.kind === 'area' ? area(r.area) : s.kind === 'sight' ? `${num(r.share * 100)}%` : length(r.length); }

  /** Marks, measures and tracks on both views. */
  show2() {
    if (!this.flat) return;
    const { doc, sel } = this;
    const list = [...doc.ways.map((w) => ({ kind: 'line', points: w.points, color: w.color, on: sel?.id === w.id, dots: false })), ...doc.shapes.map((s) => ({ kind: s.kind, points: s.points, color: s.color, on: sel?.id === s.id, text: this.textFor(s) })), ...doc.marks.map((m) => ({ kind: 'mark', points: [[m.lon, m.lat]], color: m.color, name: m.name, on: sel?.id === m.id }))];
    const d = this.draft;
    if (d) { const p = this.pointer && d.points.length ? [...d.points, [this.pointer.lon, this.pointer.lat]] : d.points; list.push({ kind: d.kind, points: p, color: COLORS[d.kind], text: p.length > 1 && d.kind !== 'area' ? length(ask('distance', { points: p }).length) : '' }); }
    this.flat.list = list;
    this.flat.spot = this.cross ?? (this.spot ? [this.spot.lon, this.spot.lat] : null);
    this.flat.draw();
    this.globe.list = list; this.globe.spot = this.flat.spot; this.globe.draw();
    if (!this.v3?.land) return;
    const v = this.v3; const { land: l } = v; const pieces = []; const tags = [];
    const step = Math.max(l.w / (l.nx - 1), l.h / (l.ny - 1)) * 1.5; const lift = l.h * 0.0006;
    for (const s of list) {
      if (s.flat || s.kind === 'mark' || !s.points.length) continue;
      const q = s.points.map((p) => this.xy(p)); if (s.kind === 'area' && q.length > 2) q.push(q[0]);
      const c = [1, 3, 5].map((i) => parseInt(s.color.slice(i, i + 2), 16) / 255);
      for (let i = 0; i + 1 < q.length; i++) { const [a, b] = [q[i], q[i + 1]]; const n = Math.min(800, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))); let was = null; for (let k = 0; k <= n; k++) { const [x, y] = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]; const now = v.inside(x, y) ? [x / v.size, y / v.size, v.heightAt(x, y) + lift] : null; if (was && now) pieces.push(...was, ...now, ...c, 1); was = now; } }
      const [x, y] = s.kind === 'area' ? q.reduce((a, p) => [a[0] + p[0] / q.length, a[1] + p[1] / q.length], [0, 0]) : q.at(-1);
      if (s.text && v.inside(x, y)) tags.push({ x, y, z: v.heightAt(x, y), text: s.text, color: s.color });
    }
    v.painter.line('ways', pieces, { wide: 3.5 });
    const dot = this.cross ?? (this.spot ? [this.spot.lon, this.spot.lat] : null);
    if (dot) { const [x, y] = this.xy(dot); if (v.inside(x, y)) tags.push({ x, y, z: v.heightAt(x, y), text: height(v.heightAt(x, y)), color: '#e0261b' }); }
    v.tags = tags;
    v.marks = doc.marks.map((m) => { const [x, y] = this.xy([m.lon, m.lat]); return { ...m, x, y, z: v.inside(x, y) ? v.heightAt(x, y) : 0 }; }).filter((m) => v.inside(m.x, m.y));
    v.seen.clear();
    v.draw();
  }
  crossed(p) { this.cross = p; this.show2(); }
  hover(p, known = false) {
    this.pointer = p;
    const at = $('#at'); if (!at) return;
    let z = p?.z;
    if (p && !known && !this.stale && this.v3?.land) { const [x, y] = this.xy([p.lon, p.lat]); if (this.v3.inside(x, y)) z = this.v3.heightAt(x, y); }
    at.textContent = p ? `${spot(p.lon, p.lat)}${z === undefined ? '' : `  ${height(z)}`}` : '';
    if (this.draft) this.show2();
  }

  // ───────────── the sun

  sunny({ shadow = true } = {}) {
    const { doc } = this; const { lon, lat } = doc.region; const z = this.zone();
    const key = [doc.date, z, lon, lat].join();
    if (this.dayOf !== key) { this.dayOf = key; const r = full('day', { ...time.day(z, doc.date), lon, lat }); this.day = { ...r.ok, curve: r.floats().slice() }; if (this.heat) { this.heat = null; if (doc.look.mode === 'heat' && !this.stale) this.hours(); } }
    const s = ask('sun', { t: this.now(), lon, lat });
    this.sun = { azimuth: s.azimuth, altitude: s.seen };
    if (this.flat) { const d = this.day; const way = (t) => (t === null ? null : ask('sun', { t, lon, lat }).azimuth); this.flat.sunWay = { ...this.sun, rise: way(d.rise), set: way(d.set) }; this.flat.draw(); }
    if (this.globe) { this.globe.sun = sunAt(this.now()); this.globe.draw(); }
    if (this.v3) { this.v3.sun = this.sun; this.v3.draw(); if (shadow) this.scene.shadow().catch((e) => this.fail(e)); }
    studies.sunNow(this);
  }
  setTime(minutes, { done = false } = {}) { this.doc.minutes = Math.min(1439, Math.max(0, minutes)); this.saved = false; this.sunny(); if (done) { this.arrange(); this.tutorial.changed(); } }
  play(on = !this.playing) {
    this.playing = on; cancelAnimationFrame(this.ticking);
    const b = $('[data-act=sun-play]'); if (b) b.innerHTML = icon(on ? 'pause' : 'play');
    if (!on) return;
    const d = this.day; const z = this.zone();
    const [a, b2] = d.rise !== null && d.set !== null && d.set > d.rise ? [time.minutesOf(z, d.rise) - 25, time.minutesOf(z, d.set) + 25] : [0, 1439];
    let was = performance.now(); let m = this.doc.minutes >= a && this.doc.minutes < b2 - 5 ? this.doc.minutes : a;
    const tick = (now) => { if (!this.playing || this.view === 'start') { this.playing = false; return; } m += Math.min(200, now - was) / 1000 * (b2 - a) / 18; was = now; if (m > b2) m = a; this.setTime(Math.max(0, m)); this.ticking = requestAnimationFrame(tick); };
    this.ticking = requestAnimationFrame(tick);
  }
  /** How long the sun shines on each point this day. */
  async hours() {
    if (this.stale) return;
    const key = this.dayOf; const d = time.day(this.zone(), this.doc.date);
    const tell = (k) => this.progress(k, L('햇빛 시간을 세는 중', 'Counting the hours of sun'), { title: L('햇빛 시간 지도', 'Map of sun hours') });
    tell(0);
    try {
      const r = await land('hours', { ...d, minutes: this.scene.land.nx > 1100 ? 30 : 20 }, undefined, tell);
      if (key !== this.dayOf || this.stale) return;
      this.heat = { ...r.ok, data: r.floats().slice() };
      this.v3.land.most = Math.max(1, r.ok.most);
      this.v3.painter.heat(this.heat.data, this.seen); this.v3.draw(); this.lower();
    } catch (e) { this.fail(e); } finally { this.progress(1, ''); }
  }

  // ───────────── the frame

  frame() {
    document.title = 'MyWorldMap';
    // The drawing surfaces live on when the page is drawn again in another language.
    const [three, flat, globe, site] = [$('#three'), $('#flat'), $('#globe'), $('#site')];
    root.innerHTML = `<header id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('시작 화면', 'Start page')}"><img src="./assets/icon.svg" alt=""><b>MyWorldMap</b><small>v${VERSION}</small></button>${button('home', 'home', L('홈', 'Home'), { cls: 'home-button', tip: L('시작 화면으로', 'To the start page') })}<nav id="menus">${[['file', 'file', '파일', 'File'], ['edit', 'pen', '편집', 'Edit'], ['view', 'eye', '보기', 'View'], ['help', 'learn', '도움말', 'Help']].map(([id, g, k, e]) => button(`menu-${id}`, g, L(k, e), { cls: 'bare' })).join('')}</nav><span id="doc" data-tauri-drag-region></span><span class="grow" data-tauri-drag-region></span><span class="sides" id="sides"></span>${desk.windowButtons()}</header>
    <div id="bar"></div>
    <main id="work"><aside id="left"></aside>${panels.splitter('left')}<section id="center"><div id="views"><div id="globe"></div><div id="flat"></div>${panels.splitter('middle')}<div id="three"></div>${smallBar()}</div>${panels.splitter('bottom')}<div id="lower"></div></section>${panels.splitter('right')}<aside id="right"></aside></main><div id="site" aria-hidden="true"></div><main id="start"></main><footer id="status"></footer>`;
    if (site) $('#site').replaceWith(site);
    let wide = 0;
    new ResizeObserver(() => { const w = $('#bar')?.clientWidth; if (w && w !== wide) { wide = w; this.fitBar(); } }).observe($('#bar'));
    // The graphs below are drawn to the width they have.
    let low = 0;
    new ResizeObserver(() => { const w = $('#lower')?.clientWidth; if (!w || Math.abs(w - low) < 4) return; low = w; clearTimeout(this.wider); this.wider = setTimeout(() => { if (this.view !== 'start' && ['sun', 'cut'].includes(this.bottom)) this.lower(); }, 80); }).observe($('#lower'));
    if (flat) { $('#flat').replaceWith(flat); $('#three').replaceWith(three); $('#globe').replaceWith(globe); this.invite(); this.parts(); return; }
    this.globe = this.ball();
    this.flat = new Map2D($('#flat'), { tool: 'select' }, {
      pick: (p, e) => this.press(p, e, 'flat'), menu: (p, e) => this.placeMenu(p, e, 'flat'), hover: (p) => this.hover(p), busy: () => this.tool !== 'select', moved: () => this.ratio(), key: (s) => this.keyFor(s), bar: (at) => this.keep({ scaleAt: at }) ?? this.dress(),
      area: (r, done) => this.drawn2(r, done),
      failed: (s, e) => { if (this.failures++ === 0) { this.note('warning', L(`‘${nameOf(s)}’ 지도의 일부를 받지 못했습니다.`, `Parts of ${nameOf(s)} did not arrive.`), e); setTimeout(() => { this.failures = 0; }, 8000); } },
    });
    for (const id of ['globe', 'flat', 'three']) $(`#${id}`).insertAdjacentHTML('beforeend', '<p class="credits"></p>');
    this.invite();
    this.parts();
  }
  /** What stands in the 3D view until an area was chosen. */
  invite() { $('#three .invite')?.remove(); $('#three').insertAdjacentHTML('beforeend', `<div class="invite nothing">${icon('make3d')}<p>${L('지도에서 3D로 볼 곳을 끌어서 고르세요. 누르기만 해도 그 둘레가 골라집니다.', 'Drag on the map over what you want in 3D. A click alone takes the land around it.')}</p>${button('tool-area-new', 'newarea', L('영역 고르기', 'Choose the area'), { cls: 'primary' })}</div>`); }
  /** While an area is drawn its size runs along in the panel; when it is done it becomes 3D. */
  drawn2(r, done) {
    if (!done) { const k = (v) => Math.round(v / 10) / 100; for (const a of ['w', 'h']) { const i = $(`[data-doc="region.${a}"]`); if (i) i.value = k(r[a]); } return; }
    this.setArea(r); if (this.tool === 'area-new') this.setTool('select');
  }
  /** The globe; without WebGL there is the flat map. */
  ball() {
    try {
      return new Globe($('#globe'), { tool: 'select', names: true, borders: true }, { pick: (p, e) => this.press(p, e, 'globe'), menu: (p, e) => this.placeMenu(p, e, 'globe'), hover: (p) => this.hover(p), moved: () => { this.ratio(); this.tutorial.changed(); }, key: (s) => this.keyFor(s), area: (r, done) => this.drawn2(r, done), failed: (s, e) => this.flat.on.failed(s, e) });
    } catch (e) {
      console.warn(e); $('#globe').innerHTML = `<div class="nothing">${icon('problems')}<p>${L('이 컴퓨터에서 3D 그래픽(WebGL 2)을 쓸 수 없어 지구본 대신 평면 지도를 보여 줍니다.', '3D graphics (WebGL 2) cannot be used on this computer; the flat map is shown instead.')}</p></div>`;
      // Everything the program asks of a globe, done by nobody.
      return { looks: {}, camera: { lon: 127, lat: 25, far: 2.6 }, list: [], calm: true, draw() {}, resize() {}, show() {}, spin() {}, setSource() {}, scale: () => 0, toScreen: () => null };
    }
  }
  /** Whose maps these are: their makers ask for it. */
  credits() {
    const by = (l) => [...new Set(l.filter(Boolean).map((s) => s.by).filter(Boolean))].join(' · ');
    const flat = by(this.layers()); const three = by([...this.layers(), this.source(this.doc.height), this.doc.look.town || this.doc.look.names ? this.source('vector') : null, this.doc.look.town ? this.source('buildings') : null, this.doc.look.things ? this.source('things') : null]);
    for (const [id, t] of [['globe', by([this.worn()])], ['flat', flat], ['three', three]]) { const p = $(`#${id} .credits`); if (p) { p.textContent = t; p.title = t; } }
  }
  /** Both views follow the settings and the look of the map. */
  dress() {
    const { s, doc } = this; const o = doc.look;
    Object.assign(this.flat.looks, { tool: this.tool, rulers: s.rulers, scaleBar: s.scaleBar, barAt: s.scaleAt, degrees: s.degrees, grid: s.grid, contours: o.contours, shade2: s.shade2 && o.shadows, sunWay: s.sunWay, zoomSpeed: s.wheelSpeed, wheelTurn: s.wheelTurn });
    this.flat.looks.names = o.names;
    Object.assign(this.globe.looks, { tool: this.tool, names: o.names, borders: s.borders, sunlit: s.sunlit, degrees: s.degrees, zoomSpeed: s.wheelSpeed, wheelTurn: s.wheelTurn, still: s.still, most: s.most * 2 });
    if (this.v3) { const was = this.v3.looks.sharp; Object.assign(this.v3.looks, o, { sharp: s.sharp, fov: s.fov, turnSpeed: s.turnSpeed, zoomSpeed: s.zoomSpeed, wheelTurn: s.wheelTurn, still: s.still, rulers: s.rulers && (this.view === '3d' ? 'both' : 'top'), scaleBar: s.scaleBar, barAt: s.scaleAt3, most: s.most }); this.v3.seen.clear(); this.v3.ground?.(); if (was !== s.sharp) this.v3.resize(); this.v3.draw(); }
    if (o.contours !== this.hadContours || o.step !== this.hadStep) { this.hadContours = o.contours; this.hadStep = o.step; this.contours(); }
    this.relief(); this.credits();
    this.flat.draw(); this.globe.draw();
  }
  parts() { this.bar(); this.leftPanel(); this.rightPanel(); this.lower(); this.status(); this.arrange(); }
  arrange() {
    const at = this.view === 'start';
    root.dataset.view = this.view;
    $('#start').hidden = !at; $('#site').hidden = !at; $('#work').hidden = at;
    $('.home-button').classList.toggle('on', at);
    this.showSite();
    panels.arrange(this);
    $('#status').hidden = !this.s.statusBar;
    $('#globe').hidden = this.view !== 'globe'; $('#flat').hidden = ['globe', '3d'].includes(this.view); $('#three').hidden = ['globe', 'map'].includes(this.view) || at; $('#three .invite').hidden = this.doc.picked;
    if (this.v3) this.v3.hidden = at || ['globe', 'map'].includes(this.view);
    this.globe.hidden = this.view !== 'globe';
    if (this.flat) this.flat.hidden = at || ['globe', '3d'].includes(this.view);
    $('#doc').title = this.path ?? '';
    $('#doc').textContent = at ? '' : `${this.doc.name || L('이름 없음', 'Untitled')}${this.saved ? '' : ' •'}`;
    if (!at && !['globe', 'map'].includes(this.view)) this.v3?.draw();
    if (!at) { this.flat.draw(); this.globe.draw(); }
  }
  /** The earth that turns behind the start page. Without 3D the page has its plain colour. */
  showSite() {
    const globe = earth.shown(this); const on = globe || this.view === 'start' && this.s.moving;
    $('#site').classList.toggle('still', !on && !this.s.moving);
    if (on && this.backdrop === undefined) { try { this.backdrop = new Globe($('#site'), { names: false }, earth.ears(this)); home.dressSite(this); } catch (e) { console.warn(e); this.backdrop = null; } }
    if (!this.backdrop) return;
    this.backdrop.hidden = !on; if (on) { this.backdrop.resize(); if (globe) earth.enter(this); else home.tune(this, this.s); } else this.backdrop.spin(0);
  }

  bar() {
    const at = this.view === 'start'; const o = this.doc.look; const { s } = this;
    const small = (act, g, ko, en, key = '', more = {}) => button(act, g, L(ko, en), { text: false, tip: `${L(ko, en)}${key ? ` (${key})` : ''}`, ...more });
    const pick = (act, tip, inside, words) => `<button type="button" class="btn pick" data-act="${act}" title="${esc(tip)}" aria-label="${esc(tip)}" aria-haspopup="menu">${inside}<span>${esc(words)}</span>${icon('down')}</button>`;
    const theme = THEMES.find((t) => t.id === s.theme) ?? THEMES[0];
    const swatch = `<i class="swatch" style="background:linear-gradient(135deg,${theme.swatch[1]} 50%,${theme.swatch[2]} 50%)"></i>`;
    const line = '<i class="line"></i>';
    const map = this.source(this.doc.map); const look = LOOK.find((l) => l[0] === o.mode);
    const work = at ? '' : `${line}<span class="group">${small('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { off: !this.past.length })}${small('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { off: !this.next.length })}</span>${line}<span class="group" id="tools" role="toolbar" aria-label="${L('도구', 'Tools')}">${TOOLS.map(([id, g, ko, en]) => small(`tool-${id}`, g, ko, en, keyOf(s, id), { on: this.tool === id })).join('')}</span>${line}<span class="segment" role="group" aria-label="${L('보기', 'View')}">${[['globe', 'globe', '지구본', 'Globe'], ['map', 'map', '지도', 'Map'], ['split', 'split', '지도와 3D', 'Map and 3D'], ['3d', 'cube', '3D', '3D']].map(([id, g, ko, en], i) => small(`view-${id}`, g, ko, en, i + 1, { on: this.view === id })).join('')}</span>${pick('basemap', L('바탕 지도', 'Base map'), icon(map?.icon === 'map' ? 'layers' : map?.icon ?? 'layers'), nameOf(map))}${pick('modes', L('3D 겉모습', 'Surface in 3D'), icon(look[1] === 'map' ? 'image' : look[1]), L(look[2], look[3]))}${line}<span class="group">${small('switch-rulers', 'ruler', '눈금자', 'Rulers', '', { on: s.rulers })}${small('switch-scaleBar', 'scalebar', '축척', 'Scale', '', { on: s.scaleBar })}${small('grid', 'fivegrid', '거리 격자', 'Grid of distances', '', { on: s.grid })}${small('switch-degrees', 'degrees', '경위도 선', 'Latitude and longitude', '', { on: s.degrees })}${small('toggle-contours', 'contour', '등고선', 'Contours', '', { on: o.contours })}${small('toggle-shadows', 'shadow', '음영과 그림자', 'Shading and shadows', '', { on: o.shadows })}${small('toggle-town', 'city', '건물', 'Buildings', '', { on: o.town })}${small('toggle-names', 'text', '지명', 'Names', '', { on: o.names })}${small('switch-borders', 'sheet', '나라 경계', 'Borders', '', { on: s.borders })}${small('switch-sunlit', 'moon', '낮과 밤', 'Day and night', '', { on: s.sunlit })}</span>${line}<span class="group">${small('sun', 'sun', '태양과 날짜', 'Sun and date', '', { on: this.bottom === 'sun' && s.bottom })}${small('make', 'make3d', '3D 만들기', 'Make it 3D', 'F5', { cls: this.doc.picked && this.stale && !this.making ? 'primary' : '', off: !this.doc.picked })}</span>`;
    $('#bar').innerHTML = `<span class="group">${small('new', 'file', '새 지도', 'New map', 'Ctrl+N')}${small('open', 'open', '열기', 'Open', 'Ctrl+O')}${small('save', 'save', '저장', 'Save', 'Ctrl+S', { off: at })}${at ? '' : small('print', 'print', '인쇄', 'Print', 'Ctrl+P')}</span>${work}<span class="grow"></span><span class="group">${pick('theme', L('테마 고르기', 'Choose a theme'), swatch, themeName(theme.id, lang()))}${small('nexttheme', 'palette', '다음 테마로', 'Next theme')}</span>${line}<span class="group"><button type="button" class="btn" data-act="language" title="${L('Switch to English', '한국어로 바꾸기')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>${small('settings', 'gear', '설정', 'Settings')}${small('about', 'info', '정보', 'About')}</span>`;
    this.fitBar();
  }
  /** The toolbar takes one row: the words of its lists go first, then the room between. */
  fitBar() {
    const bar = $('#bar');
    const full1 = () => { const kids = [...bar.children].filter((x) => x.offsetWidth && !x.matches('.grow')); return kids.length && kids.at(-1).getBoundingClientRect().right > bar.getBoundingClientRect().right - 3; };
    for (const fit of [0, 1, 2, 3, 4]) { bar.dataset.fit = fit; if (!full1()) break; }
  }
  setTool(t) {
    this.tool = t; this.draft = null;
    if (t === 'area-new' && this.view === '3d') this.show('split');
    this.dress(); this.bar(); this.show2(); this.status(); this.tutorial.changed();
  }
  leftPanel() { panels.left(this); earth.dock(this); }
  rightPanel() { panels.right(this); }
  lower() {
    const box = $('#lower');
    const tabs = [['sun', 'sun', '태양', 'Sun'], ['cut', 'profile', '단면', 'Section'], ['measures', 'measure', '측정', 'Measured'], ['log', 'log', '기록', 'Log']];
    const head = `<header class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === this.bottom && this.s.bottom ? 'on' : ''}" data-act="${id}" title="${L(k, e)}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}<span class="grow"></span>${panels.fold(this, 'bottom')}</header>`;
    if (!this.s.bottom) { box.innerHTML = head; return; }
    // While a hand is on the time it is not drawn anew.
    if (this.bottom === 'sun' && this.drawn === 'sun' && document.activeElement?.closest?.('.sunny') && document.activeElement.matches('[data-sun=slide]')) { studies.sunNow(this); return; }
    const at = this.drawn === this.bottom ? $('.scroll', box)?.scrollTop ?? 0 : 0;
    box.innerHTML = `${head}<div class="scroll">${{ sun: studies.sunPanel, cut: studies.sectionPanel, measures: studies.measurePanel, log: studies.logPanel }[this.bottom](this)}</div>`;
    this.drawn = this.bottom;
    $('.scroll', box).scrollTop = at;
    studies.sunNow(this);
  }
  open(tab) { this.bottom = tab; this.keep({ bottom: true }); this.lower(); this.arrange(); this.bar(); this.tutorial.changed(); }
  status() {
    const t = TOOLS.find((x) => x[0] === this.tool);
    $('#status').innerHTML = this.view === 'start' ? `<span>${earth.shown(this) ? L('끌기: 돌리기 · 휠: 확대·축소 · 누르기: 고르기 · 두 번 누르기: 날아가기 · 오른쪽 단추: 메뉴', 'Drag: turn · Wheel: zoom · Click: choose · Double click: fly there · Right click: menu') : `${L('준비된 위치', 'Places')} ${PLACES.length}`}</span><span class="grow"></span><span>V${VERSION}</span>` : `<span class="help">${icon(t[1])}${L(t[5], t[6])}</span><span class="grow"></span><span id="at"></span><span id="ratio"></span><span>V${VERSION}</span>`;
    this.ratio();
  }
  ratio() {
    const r = $('#ratio'); if (!r) return;
    if (this.view === 'globe') { r.textContent = `${L('고도', 'Altitude')} ${length(this.globe.camera.far * 6371008.8, 0)}`; return; }
    if (!this.flat?.w) return;
    const k = this.view === '3d' ? this.v3?.scale() : this.flat.scale(); if (!(k > 0)) return;
    const v = 1 / (k * 0.0254 / 96); const near = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 2);
    r.textContent = `1:${num(Math.round(v / near) * near)}`;
  }

  // ───────────── files

  show(view) {
    this.view = view;
    this.arrange();
    if (view === 'split' || view === '3d') { this.threeD(); this.v3?.resize(); if (this.doc.picked && this.stale && !this.making && this.s.auto) this.make(); }
    if (view === 'globe') this.globe.resize();
    this.flat.resize(); this.dress(); this.bar(); this.status(); this.rightPanel();
    this.tutorial.changed();
  }
  opened(doc, { view = doc.picked ? (this.s.view === 'globe' ? 'split' : this.s.view) : 'globe', saved = true, path = null } = {}) {
    this.scene?.stop();
    this.play(false);
    Object.assign(this, { doc, path, saved, past: [], next: [], results: {}, draft: null, sel: null, spot: null, country: null, cross: null, section: null, heat: null, seen: null, stale: true, tool: 'select', dayOf: '', madeOf: '', opened1: true, log: [] });
    this.view = view;
    this.autoZone = ask('zone', { lon: doc.region.lon, lat: doc.region.lat });
    this.arrange();
    if (this.view === 'split' || this.view === '3d') this.threeD();
    this.flat.area = this.globe.area = doc.picked ? { ...doc.region } : null; this.flat.shade = null; this.flat.contours = null; this.flat.outline = null; this.globe.country = null;
    this.flat.setSources(this.layers()); this.globe.setSource(this.worn());
    this.flat.resize(); this.globe.resize(); this.v3?.resize();
    if (doc.picked) this.flat.show(doc.region.lon, doc.region.lat, Math.max(doc.region.w, doc.region.h)); else this.flat.show(doc.region.lon, 20, 3e7);
    this.globe.show(doc.region.lon, doc.picked ? doc.region.lat : 25, doc.picked ? Math.max(4e6, doc.region.w * 8) : 1.3e7, { at: true });
    this.sunny({ shadow: false }); this.dress(); this.parts();
    return this.make();
  }
  async leave() {
    if (this.saved) return true;
    const name = this.doc.name || L('이름 없음', 'Untitled');
    const r = await keepIt(L('변경 내용을 저장할까요?', 'Save the changes?'), L(`‘${name}’에 저장하지 않은 변경이 있습니다. 저장하지 않으면 사라집니다.`, `${name} has changes that are not saved. They are lost if you do not save them.`));
    if (r === 'save') { await this.keepFile(); return this.saved; }
    return r === 'drop';
  }
  /** A place as a map of its own. */
  placeDoc(e, more = {}) {
    const camera = { x: 0, y: 0, turn: e.turn ?? 20, tilt: e.tilt ?? 38, far: e.far ?? 1.25 };
    return this.fresh({ name: nameOf(e), region: { lon: e.lon, lat: e.lat, w: e.w * 1000, h: e.h * 1000 }, map: more.map ?? e.map ?? 'esri-imagery', height: this.s.height, overlays: more.overlays ?? [], date: `${new Date().getFullYear()}-${e.date}`, minutes: e.minutes, camera, look: { up: e.up ?? 1, ...e.look, ...more.look } });
  }
  /** One of the forty places, with what a way to begin adds. */
  async visit(id, more = {}) {
    if (!(await this.leave())) return;
    const d = this.placeDoc(PLACES.find((x) => x.id === id), more);
    await this.opened(d);
    if (this.doc !== d || this.stale) return;
    if (more.after === 'hours') { this.open('sun'); this.change((x) => { x.look.mode = 'heat'; }, { undo: false }); }
    const l = this.scene.land; const top = l.z.indexOf(l.max); const at = (k) => placer(d.region).lonlat(((k % l.nx) / (l.nx - 1) - 0.5) * l.w, (0.5 - Math.floor(k / l.nx) / (l.ny - 1)) * l.h);
    if (more.after === 'sight' && top >= 0) this.addShape('sight', [at(top)], { eye: 1.7, reach: 20 });
    if (more.after === 'cut') { const b = bounds(d.region); const y2 = b[1] + (b[3] - b[1]) * (top >= 0 ? Math.floor(top / l.nx) / (l.ny - 1) : 0.5); this.addShape('cut', [fromMap(b[0] + (b[2] - b[0]) * 0.03, y2), fromMap(b[2] - (b[2] - b[0]) * 0.03, y2)]); }
    if (more.after) this.saved = true;
    this.arrange();
  }
  /** A place found by name becomes the area. */
  async goTo(f, anew = this.view === 'start') {
    // A country or a sea is looked at as a whole; a place becomes an area.
    if (['country', 'sea', 'lake'].includes(f.kind)) {
      if (anew) { if (!(await this.leave())) return; await this.opened(this.fresh()); }
      if (this.view === '3d' || this.view === 'split') this.show('globe');
      if (f.kind === 'country') { this.spot = null; this.nation(ask('country', { id: f.id })); this.showNation(); this.rightPanel(); this.show2(); } else this.fly(f, f.kind === 'sea' ? 4e6 : 6e5);
      return;
    }
    const side = Math.min(60000, Math.max(3000, f.size * 1.1));
    if (anew) { if (!(await this.leave())) return; await this.opened(this.fresh({ name: f.name, region: { lon: f.lon, lat: f.lat, w: side, h: side } })); return; }
    this.globe.show(f.lon, f.lat, Math.max(2e5, side * 6), { at: this.view !== 'globe' });
    this.setArea({ lon: f.lon, lat: f.lat, w: side, h: side }, f.name);
  }
  /** Only looks at a place, on the globe or the flat map. */
  async fly(f, wide = 4e5) {
    if (this.view === 'start') { if (!(await this.leave())) return; await this.opened(this.fresh()); }
    if (this.view === '3d' || this.view === 'split') this.show('globe');
    if (this.view === 'globe') this.globe.show(f.lon, f.lat, wide); else this.flat.show(f.lon, f.lat, wide);
    this.look({ lon: f.lon, lat: f.lat });
  }
  async search(text) {
    this.asked = text; if (!text.trim()) { this.found = null; this.leftPanel(); return; }
    this.found = []; this.finding = true; this.limbs = { ...this.limbs, found: false }; this.leftPanel();
    try { this.found = await net.find(text, lang(), this.doc.region); } catch (e) { this.fail(e); } finally { this.finding = false; }
    this.leftPanel();
  }

  /** Hands a file to the user: a dialog in the desktop program, a download in a browser. */
  save(name, data, type = 'application/octet-stream') {
    if (desk.desktop) return desk.write(name, data).then((p) => { if (p) say(L(`저장했습니다: ${p}`, `Saved: ${p}`)); }, (e) => this.fail(e));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return null;
  }
  file(ext) { return `${(this.doc.name || 'map').replace(/[\\/:*?"<>|]/g, '_')}.${ext}`; }
  /** The map itself. In the desktop program it goes back to where it came from. */
  async keepFile(anew = false) {
    const text = this.textOf();
    const before = JSON.stringify(this.doc);
    if (desk.desktop) {
      try {
        const p = await desk.write(this.file('myworld'), text, anew ? null : this.path);
        if (!p) return;
        this.path = p;
        desk.invoke('remember_file', { path: p, keep: true });
        say(L(`저장했습니다: ${p}`, `Saved: ${p}`));
      } catch (e) { this.fail(e); return; }
    } else { this.save(this.file('myworld'), text, 'application/json'); remember(this.doc.name, text); }
    this.saved = before === JSON.stringify(this.doc); this.arrange(); this.keepsake.now(true);
  }
  async openAny() {
    if (desk.desktop) { const p = await desk.pick().catch((e) => this.fail(e)); if (p) desk.openPath(this, p); return; }
    const f = await files.choose(files.ALL);
    if (f) this.openFile(f.name, f.bytes);
  }
  /** Any file the program knows, by its name. Answers whether it became the map. */
  async openFile(name, bytes) {
    const kind = name.toLowerCase().split('.').pop();
    if (files.WAYS.includes(kind)) { await files.ways(this, name, bytes); return false; }
    if (files.HEIGHTS.includes(kind)) { await files.heights(this, name, bytes); return false; }
    if (!(await this.leave())) return false;
    const text = new TextDecoder().decode(bytes);
    const ok = this.openText(text);
    if (ok && !desk.desktop) remember(this.doc.name, text);
    return ok;
  }
  /** The text of a map file as a document; what is wrong in it is put right or refused. */
  read(text) {
    let d; try { d = JSON.parse(text); } catch { throw new Error('not a map file'); }
    const r = d?.region;
    if (d?.format !== 'myworld' || ![r?.lon, r?.lat, r?.w, r?.h].every(Number.isFinite) || Math.abs(r.lat) > 85 || Math.abs(r.lon) > 180 || !(r.w >= 100 && r.w <= 1000000 && r.h >= 100 && r.h <= 1000000)) throw new Error('not a map file');
    if (d.version > FORMAT) throw new Error('made by a newer version');
    const { format, version, ...rest } = d;
    const list = (k) => (Array.isArray(rest[k]) ? rest[k] : []);
    const good = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
    const color = (c, k) => (/^#[0-9a-f]{6}$/i.test(c) ? c : COLORS[k]);
    const doc = this.fresh({ ...rest, name: String(rest.name ?? ''), overlays: list('overlays').filter((o) => typeof o === 'string'), views: list('views'), marks: list('marks').filter((m) => good([m.lon, m.lat])).map((m) => ({ ...m, color: color(m.color, 'mark') })), shapes: list('shapes').filter((s) => panels.KINDS[s.kind] && Array.isArray(s.points) && s.points.every(good)).map((s) => ({ ...s, color: color(s.color, s.kind) })), ways: list('ways').filter((s) => Array.isArray(s.points) && s.points.every(good)).map((s) => ({ ...s, color: color(s.color, 'way') })) });
    doc.picked = rest.picked !== false;
    if (!/^\d{4}-\d\d-\d\d$/.test(doc.date)) doc.date = time.today('UTC');
    doc.minutes = Math.min(1439, Math.max(0, Number(doc.minutes) || 0));
    if (!LOOK.some((l) => l[0] === doc.look.mode)) doc.look.mode = 'map';
    if (doc.zone) try { time.offset(doc.zone, 0); } catch { doc.zone = ''; }
    return doc;
  }
  openText(text) {
    try { this.opened(this.read(text)); return true; } catch (e) { this.fail(e); return false; }
  }

  // ───────────── commands

  async run(act) {
    const [a, ...more] = act.split('-');
    const rest = more.join('-');
    switch (a) {
      case 'home': this.home(); break;
      case 'recent': case 'unrecent': case 'folder': case 'continue': case 'tidy': case 'nexttip': case 'scene': case 'begin': case 'seek': case 'homeview': case 'earth': home.COMMANDS[a](this, rest); break;
      case 'menu': this.menu(rest); break;
      case 'new': if (await this.leave()) this.opened(this.fresh()); break;
      case 'open': this.openAny(); break;
      case 'save': if (this.view !== 'start') await this.keepFile(); break;
      case 'saveas': await this.keepFile(true); break;
      case 'win': desk.windowDo(rest); break;
      case 'guide': case 'lessons': this.extra(a === 'guide' ? 'guide' : 'tutorial'); break;
      case 'undo': this.step(true); break;
      case 'redo': this.step(false); break;
      case 'view': this.show(rest); break;
      case 'panel': case 'side': this.keep({ [rest]: !this.s[rest] }); this.arrange(); break;
      case 'switch': this.keep({ [rest]: !this.s[rest] }); this.dress(); this.bar(); break;
      case 'grid': { const on = !this.s.grid; this.keep({ grid: on }); this.change((d) => { d.look.grid = on; }); this.dress(); this.bar(); break; }
      case 'toggle': this.change((d) => { d.look[rest] = !d.look[rest]; }); break;
      case 'tool': this.setTool(rest || 'select'); break;
      case 'tab': this.left = rest; if (!this.s.left) { this.keep({ left: true }); this.arrange(); } this.leftPanel(); this.tutorial.changed(); break;
      case 'recover': this.recover(this.lost); break;
      case 'forget': this.lost = null; this.final = null; drop(); this.home(); break;
      case 'sun': case 'cut': case 'measures': case 'log': if (rest === 'play') this.play(); else if (rest === 'now') { const z = this.zone(); this.change((d) => { d.date = time.today(z); d.minutes = Math.round(time.minutesOf(z, Date.now())); }, { undo: false }); } else this.open(a); break;
      case 'season': this.change((d) => { d.date = `${d.date.slice(0, 4)}-${rest}`; }, { undo: false }); break;
      case 'hours': this.change((d) => { d.look.mode = d.look.mode === 'heat' ? 'map' : 'heat'; }); break;
      case 'visit': await this.visit(rest); break;
      case 'see': this.fly(PLACES.find((x) => x.id === rest), 3e5); break;
      case 'here': this.here(); break;
      case 'nation': if (rest === 'close') { this.nation(null); this.rightPanel(); } else this.showNation(); break;
      case 'capital': { const c = this.country?.capital; if (c) this.fly(c, 3e5); break; }
      case 'favour': { const { doc } = this; if (this.s.favourites.some((x) => x.lon === doc.region.lon && x.lat === doc.region.lat && x.w === doc.region.w)) { say(L('이미 즐겨찾기에 있습니다.', 'It is a favourite already.')); break; } this.keep({ favourites: [...this.s.favourites, { name: doc.name, ...doc.region }] }); this.left = 'places'; this.leftPanel(); say(L(`‘${doc.name}’을(를) 즐겨찾기에 넣었습니다.`, `${doc.name} is a favourite now.`)); break; }
      case 'favourite': { const f = this.s.favourites[rest]; if (!(await this.leave())) break; await this.opened(this.fresh({ name: f.name, region: { lon: f.lon, lat: f.lat, w: f.w, h: f.h }, look: { up: liftFor(f) } })); break; }
      case 'unfavour': this.keep({ favourites: this.s.favourites.filter((_, i) => i !== Number(rest)) }); if (this.aim?.kept !== undefined) earth.drop(this); this.leftPanel(); break;
      case 'spin': this.globe.spin(this.globe.spinning ? 0 : 6); break;
      case 'kinds': this.shut = { ...this.shut, [rest]: !this.shut?.[rest] }; this.leftPanel(); break;
      case 'map': case 'height': { const s = this.source(rest); if (s.key && !this.keyFor(s)) { say(L('이 지도는 서비스 키가 필요합니다. 설정의 ‘지도 서비스’에서 넣으세요.', 'This map needs a key of its service. Set it in Settings, Map services.')); settings(this, 'service'); break; } this.change((d) => { d[a] = rest; }); break; }
      case 'limb': this.limbs = { ...this.limbs, [rest]: !this.limbs?.[rest] }; this.leftPanel(); break;
      case 'far': this.far[rest] = !this.far[rest]; this.leftPanel(); break;
      case 'source': await addSource(this, rest); break;
      case 'unsource': this.keep({ own: this.s.own.filter((o) => o.id !== rest) }); this.change((d) => { d.overlays = d.overlays.filter((o) => o !== rest); if (d.map === rest) d.map = 'osm'; if (d.height === rest) d.height = 'terrarium'; }); this.mine(); break;
      case 'unown': { const o = this.mineHeights[rest]; await land('own-drop', { name: o.name }); this.mineHeights = (await land('own-list')).ok; this.leftPanel(); this.again(); break; }
      case 'goown': { const o = this.mineHeights[rest]; files.show(this, o); break; }
      case 'import': files.ask1(this, rest); break;
      case 'export': files.write(this, rest); break;
      case 'csv': files.csv(this); break;
      case 'print': printView(this); break;
      case 'found': this.goTo(this.found[rest]); break;
      case 'unfind': this.found = null; this.asked = ''; this.leftPanel(); break;
      case 'pick': { const [kind, ...id] = more; this.pick({ kind, id: id.join('-') }); this.reveal(); break; }
      case 'unpick': this.pick(null); break;
      case 'unspot': this.spot = null; this.show2(); this.rightPanel(); break;
      case 'drop': { const [kind, ...id] = more; this.change((d) => { const k = LISTS[kind]; d[k] = d[k].filter((x) => x.id !== id.join('-')); }); if (this.sel?.id === id.join('-')) this.pick(null); break; }
      case 'delete': if (this.sel) this.run(`drop-${this.sel.kind}-${this.sel.id}`); else say(L('먼저 표식이나 잰 것을 고르세요.', 'Choose a mark or a measure first.'), true); break;
      case 'keepview': { if (this.stale) break; const n = this.doc.views.length + 1; const c = { ...this.v3.camera }; this.change((d) => d.views.push({ id: stamp(), name: L(`장면 ${n}`, `View ${n}`), camera: c, date: d.date, minutes: d.minutes })); say(L('지금 장면을 담았습니다. ‘장소’ 패널에서 다시 봅니다.', 'View kept. Find it under Places.')); break; }
      case 'goview': { const v = this.doc.views.find((x) => x.id === rest); if (this.view === 'map' || this.view === 'globe') this.show('split'); this.change((d) => { d.date = v.date ?? d.date; d.minutes = v.minutes ?? d.minutes; }, { undo: false }); this.v3.home(v.camera); break; }
      case 'area': if (rest === 'fit' && this.view === 'globe') this.here(this.globe.camera); else if (rest === 'fit') { const f = this.flat; const edge = this.s.rulers ? 22 : 0; const b = [edge + (f.w - edge) * 0.08, edge + (f.h - edge) * 0.08, (f.w - edge) * 0.84, (f.h - edge) * 0.84]; this.setArea(f.fromBox(b)); } break;
      case 'make': if (!this.doc.picked) { say(L('먼저 지도에서 영역을 고르세요.', 'Choose an area on the map first.')); break; } this.stale = true; if (this.view === 'map' || this.view === 'globe') this.show('split'); await this.make(); this.bar(); break;
      case 'work': this.work?.fold(rest === 'fold'); break;
      case 'stop': this.scene?.stop(); this.making = false; this.bar(); break;
      case 'fit': { const r = this.doc.region; if (this.view === 'globe') { if (this.doc.picked) this.globe.show(r.lon, r.lat, Math.max(r.w, r.h) * 4); else this.globe.show(this.globe.camera.lon, 20, 1.3e7); break; } if (!this.doc.picked) { this.flat.show(r.lon, 20, 3e7); break; } this.flat.show(r.lon, r.lat, Math.max(r.w, r.h)); this.v3?.land && this.v3.home(this.doc.camera); break; }
      case 'north': this.v3?.turnTo(0); break;
      case 'above': if (this.view === 'map' || this.view === 'globe') this.show('split'); this.v3?.turnTo(0, 90); break;
      case 'corner': if (this.view === 'map' || this.view === 'globe') this.show('split'); this.v3?.turnTo(20, 42); break;
      case 'look': this.change((d) => { d.look = { ...LOOKS }; }); break;
      case 'mode': this.change((d) => { d.look.mode = rest; }); if (this.doc.picked && (this.view === 'map' || this.view === 'globe')) this.show('split'); break;
      case 'basemap': showMenu(this.sources.filter((x) => x.kind === 'map' && (!x.key || this.keyFor(x)) && (!x.area || x.id === this.doc.map || (this.doc.region.lon >= x.area[0] && this.doc.region.lon <= x.area[2] && this.doc.region.lat >= x.area[1] && this.doc.region.lat <= x.area[3]))).map((x) => ({ icon: x.icon, label: nameOf(x), checked: x.id === this.doc.map, run: () => this.run(`map-${x.id}`) })), $('[data-act=basemap]')); break;
      case 'modes': showMenu(LOOK.map(([id, g, ko, en]) => ({ icon: g, label: L(ko, en), checked: this.doc.look.mode === id, run: () => this.run(`mode-${id}`) })), $('[data-act=modes]')); break;
      case 'theme': showMenu(THEMES.map((t) => ({ swatch: t.swatch, label: themeName(t.id, lang()), checked: t.id === this.s.theme, run: () => this.wear(t.id) })), $('[data-act=theme]'), 'two'); break;
      case 'nexttheme': { const t = nextThemeId(this.s.theme); this.wear(t === CUSTOM ? THEMES[0].id : t); break; }
      case 'language': this.keep({ language: lang() === 'ko' ? 'en' : 'ko' }); setLanguage(this.s.language); this.relabel(); break;
      case 'settings': settings(this, rest || 'general'); break;
      case 'about': this.about(); break;
      case 'sources': this.about2(); break;
      case 'tutorial': this.teach(); break;
      case 'keys': this.keys(); break;
      default: console.error(`unknown command ${act}`);
    }
  }
  /** Brings what was chosen into sight. */
  reveal() {
    const it = this.chosen(); if (!it) return;
    const p = it.points ?? [[it.lon, it.lat]]; const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])]; const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    if (this.view === 'globe') { this.globe.show(...mid); return; }
    const q = this.flat.toScreen(...mid); if (this.flat.w && (q[0] < 40 || q[1] < 40 || q[0] > this.flat.w - 40 || q[1] > this.flat.h - 40)) this.flat.show(...mid);
    if (this.v3?.land && this.view !== 'map') { const [x, y] = this.xy(mid); if (this.v3.inside(x, y)) this.v3.flyTo(x, y); }
  }
  wear(id) { this.keep({ theme: id }); this.theme(); this.bar(); }
  relabel() {
    const was = this.view;
    this.scene?.speak();
    this.frame();
    desk.fitWindow();
    this.theme();
    if (was === 'start') this.home(); else { this.credits(); this.v3?.resize(); this.flat.resize(); }
    if (this.tutorial.running) this.tutorial.show();
  }
  /** A window beside the program: the guide, the tutorial, printing. */
  extra(name) {
    const page = { guide: 'guide.html#guide', tutorial: 'guide.html#tutorial', print: 'print.html' }[name];
    const title = { guide: L('사용 설명서', 'User’s guide'), tutorial: L('튜토리얼', 'Tutorial'), print: L('인쇄', 'Print') }[name];
    if (desk.desktop) desk.invoke('open_window', { name, title: `${title} — MyWorldMap`, dark: Boolean(this.colours.dark) }).catch((e) => this.fail(e));
    else if (!window.open(page, `myworldmap-${name === 'print' ? 'print' : 'guide'}`, 'width=1180,height=820')) say(L('팝업이 막혀 창을 열지 못했습니다.', 'The browser blocked the window.'), true);
  }

  menu(id) {
    const at = $(`[data-act="menu-${id}"]`);
    const m = (act, glyph, ko, en, key = '', more = {}) => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act), ...more });
    const work = this.view !== 'start'; const only = (l) => (work ? l : []); const no = { disabled: this.stale };
    const items = {
      file: [m('new', 'file', '새 지도', 'New map', 'Ctrl+N'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), ...only([null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), ...(desk.desktop ? [m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S')] : []), m('print', 'print', '인쇄…', 'Print…', 'Ctrl+P', no), null, m('import-ways', 'route', '경로 열기: GPX, KML, GeoJSON…', 'Open a track: GPX, KML, GeoJSON…'), m('import-heights', 'import', '고도 파일 열기: GeoTIFF, HGT, ASC…', 'Open heights: GeoTIFF, HGT, ASC…'), null, m('export-stl', 'print3d', '3D 프린트용 STL…', 'STL for 3D printing…', '', no), m('export-glb', 'cube', '3D 모델 GLB (지도 입힘)', '3D model GLB with the map', '', no), m('export-obj', 'form', '3D 모델 OBJ', '3D model OBJ', '', no), m('export-tif', 'terrain', '고도 GeoTIFF', 'Heights as GeoTIFF', '', no), m('export-png16', 'shade', '고도 그림 PNG (16비트)', 'Height picture PNG (16 bit)', '', no), m('export-asc', 'table', '고도 표 ASC', 'Heights as ASC', '', no), m('export-dxf', 'contour', '등고선 DXF', 'Contours as DXF', '', no), m('export-geojson', 'globe', '등고선 GeoJSON', 'Contours as GeoJSON', '', no), null, m('export-picture', 'image', '3D 그림 PNG', 'Picture of the 3D view', '', no), m('export-flat', 'map', '지도 그림 PNG', 'Picture of the map'), m('export-globe', 'aerial', '지구본 그림 PNG', 'Picture of the globe')])],
      edit: [m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { disabled: !this.past.length }), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { disabled: !this.next.length }), null, ...TOOLS.map(([t, g, ko, en]) => m(`tool-${t}`, g, ko, en, keyOf(this.s, t), { checked: this.tool === t })), null, m('area-fit', 'fit', '보이는 지도를 영역으로', 'Take what the map shows'), m('favour', 'kept', '이 영역을 즐겨찾기에', 'Keep the area as a favourite', '', { disabled: !this.doc.picked }), m('make', 'make3d', '3D 만들기', 'Make it 3D', 'F5'), m('keepview', 'camera', '지금 3D 장면 담기', 'Keep this 3D view', '', no), m('delete', 'trash', '고른 것 지우기', 'Delete what is chosen', 'Del', { disabled: !this.sel })],
      view: [...only([m('view-globe', 'globe', '지구본', 'Globe', '1', { checked: this.view === 'globe' }), m('view-map', 'map', '지도', 'Map', '2', { checked: this.view === 'map' }), m('view-split', 'split', '지도와 3D', 'Map and 3D', '3', { checked: this.view === 'split' }), m('view-3d', 'cube', '3D', '3D', '4', { checked: this.view === '3d' }), null, m('fit', 'fit', '영역에 맞추기', 'Fit the area', 'Home'), m('north', 'north', '북쪽이 위로', 'North up', 'N'), m('above', 'floor', '바로 위에서', 'From above'), m('corner', 'mountain', '비스듬히', 'From a corner'), null, ...LOOK.slice(1).map(([i, g, ko, en]) => m(`mode-${i}`, g, ko, en, '', { checked: this.doc.look.mode === i })), m('mode-map', 'image', '지도 입히기', 'The map', '', { checked: this.doc.look.mode === 'map' }), null, m('sun', 'sun', '태양과 날짜', 'Sun and date'), m('sun-play', 'play', '하루 돌려 보기', 'Play the day'), m('spin', 'rotate', '지구본 저절로 돌리기', 'Let the globe turn', '', { checked: Boolean(this.globe.spinning), disabled: this.view !== 'globe' }), null]), m('nexttheme', 'palette', '다음 테마로', 'Next theme'), { flag: switchFlag(lang()), label: L('English', '한국어'), run: () => this.run('language') }],
      help: [m('tutorial', 'learn', '튜토리얼 시작', 'Start the tutorial'), m('lessons', 'lesson', '튜토리얼 문서', 'Tutorial document'), m('guide', 'guide', '사용 설명서', 'User’s guide'), m('keys', 'shortcuts', '단축키', 'Shortcuts', 'F1'), m('sources', 'layers', '지도 출처', 'Sources of the maps'), m('about', 'info', '프로그램 정보', 'About')],
    }[id];
    showMenu(id === 'edit' && !work ? [m('new', 'file', '새 지도', 'New map')] : items, at);
  }
  /** What can be done with a mark, a measure or a track that is chosen. */
  itemRows(h, it) {
    const t = (glyph, ko, en, run) => ({ glyph, label: L(ko, en), run });
    return [t('search', '가까이 보기', 'Bring into view', () => this.reveal()), ...(h.kind === 'mark' ? [t('viewshed', '여기서 보이는 범위', 'What is seen from here', () => this.addShape('sight', [[it.lon, it.lat]], { eye: 1.7, reach: 20 }))] : []), ...(it.kind === 'line' || it.kind === 'cut' || h.kind === 'way' ? [t('profile', '단면 보기', 'Show the section', () => this.open('cut')), t('export', '단면 CSV', 'Section as CSV', () => files.csv(this))] : []), t('trash', '지우기', 'Delete', () => this.run('delete'))];
  }
  /** What fits the place or the thing under the mouse, as rows of pictures. */
  placeMenu(p, e, on) {
    const h = p && this.hit(e, on); if (h) this.pick(h); else if (p) this.look(p);
    const it = h && this.chosen();
    const t = (glyph, ko, en, run) => ({ glyph, label: L(ko, en), run });
    const here = p ? [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))] : null;
    const rows = it ? [this.itemRows(h, it)]
      : p ? [[t('mark', '표식 꽂기', 'Mark here', () => { const m = { id: stamp(), name: L(`표식 ${this.doc.marks.length + 1}`, `Mark ${this.doc.marks.length + 1}`), lon: here[0], lat: here[1], color: COLORS.mark }; this.change((d) => d.marks.push(m)); this.heights(); this.pick({ kind: 'mark', id: m.id }); }), ...(this.doc.picked && !this.stale ? [t('viewshed', '여기서 보이는 범위', 'What is seen from here', () => this.addShape('sight', [here], { eye: 1.7, reach: 20 }))] : []), t('make3d', '이 둘레를 3D로', 'The land around it in 3D', () => this.here({ lon: here[0], lat: here[1] })), ...(this.doc.picked && on !== 'globe' ? [t('newarea', '여기를 영역 가운데로', 'Centre the area here', () => this.change((d) => { [d.region.lon, d.region.lat] = here; }))] : []), t('copy', '좌표 복사', 'Copy the coordinates', () => this.copy(`${here[1]}, ${here[0]}`))],
        [...(on === 'three' ? [t('search', '가까이 날아가기', 'Fly closer', () => { const [x, y] = this.xy(here); this.v3.flyTo(x, y, this.v3.camera.far * this.v3.size / 1.35 * 0.45); }), t('flood', '물을 이 높이로', 'Water up to here', () => { const [x, y] = this.xy(here); const z = Math.round(this.v3.heightAt(x, y)); this.change((d) => { d.look.water = true; d.look.level = z; }); }), t('camera', '장면 담기', 'Keep this view', () => this.run('keepview'))] : on === 'globe' ? [t('search', '가까이 날아가기', 'Fly closer', () => this.globe.show(...here, this.globe.w / this.globe.scale() * 0.35)), t('fit', '지구 전체', 'The whole earth', () => this.globe.show(...here, 1.3e7)), ...(this.country ? [t('sheet', `${nameOf(this.country)} 전체`, `All of ${nameOf(this.country)}`, () => this.showNation())] : [])] : [t('search', '확대', 'Zoom in', () => { const r = e.target.getBoundingClientRect(); this.flat.zoomBy(1.5, e.clientX - r.left, e.clientY - r.top); }), t('fit', '영역에 맞추기', 'Fit the area', () => this.run('fit'))])]]
        : [[t('fit', '영역에 맞추기', 'Fit the area', () => this.run('fit')), t('north', '북쪽이 위로', 'North up', () => this.run('north')), t('mountain', '비스듬히', 'From a corner', () => this.run('corner'))]];
    this.strip(it ? it.name : p ? spot(p.lon, p.lat) : L('3D 보기', '3D view'), rows, { x: e.clientX, y: e.clientY });
  }
  strip(name, rows, at) {
    const all = rows.flat().map((r) => ({ icon: r.glyph, label: r.label, run: r.run }));
    showMenu(all, at, 'strip');
    const box = $('.menu.strip');
    for (const b of box.querySelectorAll('button')) { b.title = all[b.dataset.i].label; b.setAttribute('aria-label', all[b.dataset.i].label); }
    box.insertAdjacentHTML('afterbegin', `<b>${esc(name)}</b>`);
    let n = 0; for (const r of rows.slice(0, -1)) { n += r.length; box.querySelector(`[data-i="${n}"]`)?.insertAdjacentHTML('beforebegin', '<hr>'); }
    box.style.left = `${Math.max(4, Math.min(at.x, innerWidth - box.offsetWidth - 4))}px`; box.style.top = `${Math.max(4, Math.min(at.y + 2, innerHeight - box.offsetHeight - 4))}px`;
  }
  async copy(text) { try { await navigator.clipboard.writeText(text); say(L(`복사했습니다: ${text}`, `Copied: ${text}`)); } catch { say(text); } }

  // ───────────── dialogs

  async about() { const build = desk.desktop ? await desk.invoke('app_info') : null; dialog({ id: 'about', icon: 'info', title: L('프로그램 정보', 'About'), width: 480, body: `<div class="about"><img src="./assets/icon.svg" alt=""><div><h3>MyWorldMap V${VERSION}</h3><p>${L('지구본에서 세계를 둘러보고, 고른 곳은 3D로 봅니다.', 'Look round the world on a globe and see any part of it in 3D.')}</p></div></div><dl><dt>${L('만든이', 'Author')}</dt><dd>SHKWON(knix008@naver.com)</dd><dt>${L('엔진', 'Engine')}</dt><dd>Rust · WebAssembly</dd><dt>3D</dt><dd>WebGL 2</dd>${build ? `<dt>${L('빌드', 'Build')}</dt><dd>${esc(`${new Date(build.buildTime * 1000).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')} · ${build.commit}`)}</dd><dt>${L('대상', 'Target')}</dt><dd>${esc(`${build.target} · Tauri ${build.tauri}`)}</dd>` : ''}</dl>` }); }
  about2() {
    dialog({ id: 'sources', icon: 'layers', title: L('지도 출처', 'Sources of the maps'), width: 760, body: `<div class="credit-list">${this.sources.map((s) => `<div>${icon(s.icon)}<b>${esc(nameOf(s))}</b><small>${esc(s.by ?? '')}</small>${s.link ? `<button type="button" class="btn bare" data-link="${esc(s.link)}" title="${esc(s.link)}" aria-label="${L('사이트 열기', 'Open the site')}">${icon('link')}</button>` : '<i></i>'}</div>`).join('')}</div>`, mount: (box) => box.addEventListener('click', (e) => { const l = e.target.closest('[data-link]'); if (l) this.web(l.dataset.link); }) });
  }
  keys() { dialog({ id: 'keys', icon: 'shortcuts', title: L('단축키', 'Shortcuts'), width: 620, body: `<dl class="keys">${TOOLS.filter((t) => keyOf(this.s, t[0])).map((t) => `<dt><kbd>${esc(keyOf(this.s, t[0]))}</kbd></dt><dd>${L(t[2], t[3])}</dd>`).join('')}${[['1 2 3 4', L('지구본, 지도, 지도와 3D, 3D', 'Globe, map, both, 3D')], ['Home', L('영역에 맞추기', 'Fit the area')], ['N', L('북쪽이 위로', 'North up')], ['F5', L('3D 만들기', 'Make it 3D')], [', .', L('한 시간 전, 뒤', 'An hour back, on')], ['Space', L('하루 돌려 보기', 'Play the day')], ['+ −', L('확대, 축소', 'Closer, farther')], ['Q E', L('3D 돌리기', 'Turn in 3D')], [L('Ctrl+끌기', 'Ctrl+drag'), L('3D를 상하좌우로 옮기기', 'Move the 3D view')], ['Enter', L('선·둘레 끝내기', 'End a line or outline')], ['Esc', L('그만두기', 'Stop')], ['Del', L('지우기', 'Delete')], ['Ctrl+Z / Y', L('실행 취소 / 다시 실행', 'Undo / redo')], ['Ctrl+P', L('인쇄', 'Print')], ['Ctrl+S', L('저장', 'Save')]].map(([k, v]) => `<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`).join('')}</dl>`, buttons: [['change', 'pen', L('단축키 바꾸기…', 'Change the keys…')], ['ok', 'check', L('확인', 'OK'), true]] }).then((r) => { if (r === 'change') settings(this, 'keys'); }); }

  // ───────────── start page and tutorial

  home() {
    this.view = 'start';
    this.play(false); this.draft = null;
    // First the frame of the page, then its cards: they are measured as they stand.
    this.bar(); this.status(); this.arrange();
    home.draw(this);
  }
  async welcome() {
    const steps = lessons();
    const done = this.s.lessons;
    let at = Math.max(0, steps.findIndex((_, i) => !done.includes(i)));
    const shown = () => `<img src="./doc/images/${lang()}/step${at + 1}.webp" alt=""><b><i>${at + 1}</i><span>${esc(steps[at].title)}</span></b><p>${esc(steps[at].text)}</p>`;
    const r = await dialog({
      id: 'welcome', icon: 'learn', title: L('튜토리얼', 'Tutorial'), width: 780,
      body: `<div class="offer"><div class="offer-head"><img src="./assets/icon.svg" alt=""><div><h3>${L('튜토리얼을 시작할까요?', 'Start the tutorial?')}</h3><p>${L('지구본을 돌리는 것부터 고른 산을 3D로 보는 것까지 열 단계로 배웁니다. 막히면 프로그램이 대신 해 줍니다. 도움말에서 언제든 다시 시작할 수 있습니다.', 'Ten steps, from turning the globe to a mountain in 3D. If you get stuck, the program does the step for you. You can start it again from Help at any time.')}</p></div></div><div class="offer-look" data-look>${shown()}</div><div class="offer-steps">${steps.map((s, i) => `<button type="button" class="${i === at ? 'on' : ''} ${done.includes(i) ? 'done' : ''}" data-step="${i}"><i>${i + 1}</i><span>${esc(s.title)}</span>${done.includes(i) ? icon('check') : ''}</button>`).join('')}</div><label class="check"><input type="checkbox" data-again ${this.s.tutorial ? '' : 'checked'}><span>${L('다시 보지 않기', 'Don’t show this again')}</span></label></div>`,
      buttons: [['later', 'clock', L('나중에', 'Not now')], ['look', 'sample', L('40개 위치 보기', 'See the forty places')], ['go', 'play', L('튜토리얼 시작', 'Start the tutorial'), true]],
      mount: (box) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (!b) return; at = Number(b.dataset.step); for (const o of box.querySelectorAll('[data-step]')) o.classList.toggle('on', o === b); $('[data-look]', box).innerHTML = shown(); }),
      press: (b, box) => { this.keep({ tutorial: !$('[data-again]', box).checked }); },
    });
    if (r === 'go') this.teach(at);
    if (r === 'look') $('[data-card=places]')?.scrollIntoView({ behavior: 'smooth' });
  }
  async teach(from = 0) {
    if (!(await this.leave())) return;
    this.keep({ left: true, right: true, bottom: true });
    this.opened(this.fresh({ name: L('튜토리얼', 'Tutorial'), map: 'esri-imagery', minutes: 720 }), { view: 'globe' });
    this.tutorial.start(from);
  }
  finished() { this.keep({ tutorialDone: true }); say(L('다 배웠습니다. 이제 40개 위치를 열거나 가고 싶은 곳을 찾아보세요.', 'All done. Open one of the forty places or look for one you like.')); }

  // ───────────── input

  /** What was typed or chosen in the panels. */
  set(key, v) {
    const [a, b] = key.split('.');
    if (a === 'region') { const val = b === 'w' || b === 'h' ? Math.round(v * 1000) : v; this.change((d) => { d.region[b] = val; }); const r = this.doc.region; this.flat.show(r.lon, r.lat, Math.max(r.w, r.h)); if (this.view === 'globe' || this.view === 'map') this.show('split'); return; }
    this.change((d) => { if (b) d[a][b] = v; else d[a] = v; });
  }
  wire() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act], [data-visit], [data-color]');
      if (!b || b.disabled || !root.contains(b)) return;
      if (b.dataset.act !== undefined) this.run(b.dataset.act);
      else if (b.dataset.visit) this.visit(b.dataset.visit);
      else this.change(() => { this.chosen().color = b.dataset.color; });
    });
    document.addEventListener('change', (e) => {
      const t = e.target; const d = t.dataset;
      if (!root.contains(t)) return;
      const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || 0)) : t.value;
      if (d.doc) this.set(d.doc, v);
      else if (d.item) { const it = this.chosen(); if (it) this.change(() => { it[d.item] = v; }); }
      else if (d.setting) { this.keep({ [d.setting]: v }); this.again(); }
      else if (d.overlay) this.change((x) => { x.overlays = this.sources.filter((s) => (s.id === d.overlay ? t.checked : x.overlays.includes(s.id))).map((s) => s.id); });
      else if (d.sun === 'date' && /^\d{4}-\d\d-\d\d$/.test(v)) this.change((x) => { x.date = v; }, { undo: false });
      else if (d.sun === 'zone') this.change((x) => { x.zone = v; });
      else if (d.sun === 'slide') this.setTime(Number(v), { done: true });
      else if (d.sun === 'time' && v) { const [h, m] = v.split(':').map(Number); this.setTime(h * 60 + m, { done: true }); }
    });
    document.addEventListener('input', (e) => { const t = e.target; if (t.dataset.sun === 'slide') { this.play(false); this.setTime(Number(t.value)); } });
    document.addEventListener('pointermove', (e) => studies.readSection(this, e));
    panels.walkTree(this);
    context.wire(this);
    document.addEventListener('keydown', (e) => { if ('find' in e.target.dataset && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); this.search(e.target.value); } });
    root.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    root.addEventListener('drop', async (e) => { const f = e.dataTransfer.files[0]; if (!f) return; e.preventDefault(); this.openFile(f.name, new Uint8Array(await f.arrayBuffer())); });
    addEventListener('keydown', (e) => {
      if (dialogOpen() || (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range') || e.isComposing) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const go = (act) => { e.preventDefault(); this.run(act); };
      if (ctrl) { const act = { n: 'new', o: 'open', s: e.shiftKey && desk.desktop ? 'saveas' : 'save', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', p: 'print' }[k]; if (act && (this.view !== 'start' || act === 'new' || act === 'open')) go(act); return; }
      if (e.key === 'F1') { go('keys'); return; }
      if (this.view === 'start') { if (!e.altKey) earth.key(this, e); return; }
      if (e.altKey) return;
      if (e.key === 'F5') { go('make'); return; }
      if (e.key === 'Escape') { closeMenu(); if (this.draft) { this.draft = null; this.show2(); } else if (this.tool !== 'select') this.setTool('select'); else { this.spot = null; this.pick(null); } return; }
      if (e.key === 'Enter' && this.draft) { e.preventDefault(); this.finish(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { go('delete'); return; }
      if (e.key === 'Home') { go('fit'); return; }
      if (e.key === ' ' && e.target.tagName !== 'BUTTON') { go('sun-play'); return; }
      if (k === ',' || k === '.') { e.preventDefault(); this.setTime((this.doc.minutes + (k === '.' ? 60 : 1380)) % 1440, { done: true }); return; }
      const view = { 1: 'globe', 2: 'map', 3: 'split', 4: '3d' }[k];
      if (view) { go(`view-${view}`); return; }
      const tool = TOOLS.find((t) => keyOf(this.s, t[0]).toLowerCase() === k);
      if (tool) go(`tool-${tool[0]}`); else if (k === 'n') go('north');
    });
    addEventListener('beforeunload', (e) => { if (!this.saved && !desk.desktop) e.preventDefault(); });
  }
}

new App().boot().catch((e) => { console.error(e); root.innerHTML = `<p class="fatal">${esc(e.message)}</p>`; });
