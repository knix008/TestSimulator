// The page editor of the technical drawing workbench: a drawing page shown as SVG instead of the 3D view (a tab next to
// it, like a spreadsheet). The wheel zooms about the pointer; dragging the background pans (the middle button
// always pans); clicking selects a view, dimension or annotation, dragging moves it (one undo step: the move
// runs in a document transaction); double-clicking edits it. Dimension and annotation commands hand the editor
// a tool (startTool): it snaps to the views' vertices, edges and circles, collects the picks and makes the object.
// Styles: src/styles-page.css (class names start with "pv-").
import '../styles-page.css';
import { icon } from '../icons.js';
import { command, commandLabel, commandTipText } from '../wb/registry.js';
import { pageFocus, setPageFocus, dimensionFromPicks, centerLineFromPicks, hatchFromPoints } from '../wb/techdraw.js';
import { composePage, primSvg, ownerAt, dimOffsetFor, pageSvg } from '../wb/techdraw-compose.js';
import { polylineCircle, segmentDistance, dist2, polylineDistance } from '../wb/techdraw-geom.js';
import { embedFonts } from '../cad/text-metrics.js';

const TEXT = {
  missing: ['도면 페이지가 문서에 없습니다.', 'The drawing page is no longer in the document.'],
  fit: ['페이지 맞춤', 'Fit page'], zoomIn: ['확대', 'Zoom in'], zoomOut: ['축소', 'Zoom out'], actual: ['실제 크기 (100%)', 'Actual size (100%)'],
  hint: ['끌어서 옮기기 · 휠로 확대 · 두 번 눌러 편집', 'Drag to move · wheel to zoom · double-click to edit'],
  pickDistance: ['꼭짓점 두 개 또는 직선 모서리 하나를 누르세요 (Esc 취소)', 'Click two vertices or one straight edge (Esc cancels)'],
  pickCircle: ['원 또는 호를 누르세요 (Esc 취소)', 'Click a circle or an arc (Esc cancels)'],
  pickAngle: ['직선 모서리 두 개를 누르세요 (Esc 취소)', 'Click two straight edges (Esc cancels)'],
  pickCenter: ['원 하나, 직선 두 개 또는 점 두 개를 누르세요 (Esc 취소)', 'Click a circle, two lines or two points (Esc cancels)'],
  pickHatch: ['영역의 꼭짓점을 차례로 누르고 Enter (또는 두 번 누르기)', 'Click the corners of the area, then Enter (or double-click)'],
  pickTarget: ['가리킬 곳을 누르세요 (Esc 취소)', 'Click what it points at (Esc cancels)'],
  pickPlace: ['놓을 곳을 누르세요 (Esc 취소)', 'Click where it goes (Esc cancels)'],
  sameView: ['같은 뷰 안에서 고르세요.', 'Pick in the same view.'],
  editDim: ['치수 편집', 'Edit dimension'], editText: ['글 편집', 'Edit text'],
  override: ['대체 글자 (비우면 측정값)', 'Override text (empty: measured value)'], decimals: ['소수 자릿수', 'Decimals'], offset: ['치수선 거리 (mm)', 'Offset (mm)'],
  tolPlus: ['위 공차', 'Upper tolerance'], tolMinus: ['아래 공차', 'Lower tolerance'], text: ['글', 'Text'], prefix: ['앞 글자', 'Prefix'], suffix: ['뒤 글자', 'Suffix'],
};

const MOVABLE = new Set(['td.view', 'td.projGroup', 'td.section', 'td.detail', 'td.text', 'td.balloon', 'td.symbol', 'td.bom', 'td.leader']);
const SNAP_PX = 9;

const el = (tag, cls, attrs = {}) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }
  return e;
};
const escAttr = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class PageView {
  constructor(host, { app, name }) {
    this.host = host;
    this.app = app;
    this.name = name;
    this.zoom = 2;            // screen px per page mm
    this.pan = [20, 20];      // screen px of the page's top-left corner
    this.model = null;
    this.tool = null;
    this.picks = [];
    this.hover = null;
    this.drag = null;
    this.frameId = 0;
    this.dirty = true;
    this.disposers = [];
    this.fitted = false;
    this.selKey = '';
    this.build();
    const doc = this.doc();
    if (doc?.on) this.disposers.push(doc.on((type) => this.onDocEvent(type)));
    const timer = setInterval(() => { const k = this.selectionKey(); if (k !== this.selKey) { this.selKey = k; this.paintSelection(); } }, 250);
    this.disposers.push(() => clearInterval(timer));
    setPageFocus(name, this);
    this.render();
  }

  t(key) { return TEXT[key]?.[this.app.lang?.() === 'ko' ? 0 : 1] ?? key; }
  doc() { return this.app.doc?.() ?? null; }
  page() { const p = this.doc()?.get(this.name); return p?.type === 'td.page' ? p : null; }

  // ───────────────────────── DOM

  build() {
    this.root = el('div', 'pv-root');
    this.root.pageView = this; // for scripts and tests
    this.bar = el('div', 'pv-bar');
    const button = (id, iconName, title, fn) => {
      const b = el('button', 'pv-button', { type: 'button', title, 'data-pv': id });
      b.innerHTML = icon(iconName);
      b.addEventListener('click', fn);
      return b;
    };
    const sep = () => el('span', 'pv-sep');
    this.bar.append(
      button('fit', 'fitPage', this.t('fit'), () => this.fit()),
      button('in', 'zoomIn', this.t('zoomIn'), () => this.zoomAt(1.25)),
      button('out', 'zoomOut', this.t('zoomOut'), () => this.zoomAt(0.8)),
      sep(),
    );
    this.commandButtons = [
      ['td.view', 'tdView'], ['td.projGroup', 'tdProjGroup'], ['td.section', 'tdSection'], ['td.detail', 'tdDetail'], null,
      ['td.dimLength', 'tdDimLength'], ['td.dimHorizontal', 'tdDimHorizontal'], ['td.dimVertical', 'tdDimVertical'], ['td.dimRadius', 'tdDimRadius'], ['td.dimDiameter', 'tdDimDiameter'], ['td.dimAngle', 'tdDimAngle'], null,
      ['td.text', 'tdText'], ['td.balloon', 'tdBalloon'], ['td.leader', 'tdLeader'], ['td.centerLine', 'tdCenterLine'], ['td.hatch', 'tdHatch'], ['td.surfaceFinish', 'tdSurfaceFinish'], ['td.weld', 'tdWeld'], ['td.datum', 'tdDatum'], ['td.bom', 'tdBom'], null,
      ['td.toggleHidden', 'tdHiddenLines'], ['td.update', 'tdUpdate'], null,
      ['td.exportSvg', 'tdExportSvg'], ['td.exportDxf', 'tdExportDxf'], ['td.exportPdf', 'tdExportPdf'], ['td.print', 'tdPrint'],
    ];
    for (const item of this.commandButtons) {
      if (!item) { this.bar.append(sep()); continue; }
      const [id, ic] = item;
      const b = button(id, ic, this.commandTitle(id), () => this.app.run?.(id));
      this.bar.append(b);
    }
    this.status = el('span', 'pv-status', { text: this.t('hint') });
    this.bar.append(this.status);
    this.canvas = el('div', 'pv-canvas', { tabindex: '0' });
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'pv-svg');
    this.canvas.append(this.svg);
    this.message = el('div', 'pv-message');
    this.root.append(this.bar, this.canvas, this.message);
    this.host.append(this.root);

    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); this.disposers.push(() => target.removeEventListener(type, fn, opts)); };
    on(this.canvas, 'wheel', (e) => { e.preventDefault(); this.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, this.local(e)); }, { passive: false });
    on(this.canvas, 'pointerdown', (e) => this.onDown(e));
    on(this.canvas, 'pointermove', (e) => this.onMove(e));
    on(this.canvas, 'pointerup', (e) => this.onUp(e));
    on(this.canvas, 'pointercancel', (e) => this.onUp(e));
    on(this.canvas, 'dblclick', (e) => this.onDouble(e));
    on(this.canvas, 'keydown', (e) => this.onKey(e));
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => { if (!this.fitted) this.fit(); else this.schedule(); });
      ro.observe(this.canvas);
      this.disposers.push(() => ro.disconnect());
    }
  }

  commandTitle(id) {
    const lang = this.app.lang?.() === 'ko' ? 'ko' : 'en';
    const c = command(id);
    const tip = commandTipText(c, lang);
    return c ? `${commandLabel(c, lang)}${tip ? ` — ${tip}` : ''}` : id;
  }

  destroy() {
    for (const d of this.disposers.splice(0)) { try { d(); } catch { /* gone */ } }
    if (this.frameId) cancelAnimationFrame(this.frameId);
    if (this.drag?.transaction) { try { this.doc()?.commitTransaction(); } catch { /* closed */ } }
    if (pageFocus.view === this) setPageFocus(null, null);
    this.root.remove();
  }

  onDocEvent(type) {
    if (['recomputed', 'changed', 'touch', 'add', 'label', 'remove', 'view'].includes(type)) { this.dirty = true; this.schedule(); }
  }

  schedule() {
    if (this.frameId) return;
    this.frameId = requestAnimationFrame(() => { this.frameId = 0; this.render(); });
  }

  selectionKey() { return (this.app.selectedObjects?.() ?? []).join('|'); }

  // ───────────────────────── view

  local(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  toPage([sx, sy]) { return [(sx - this.pan[0]) / this.zoom, (sy - this.pan[1]) / this.zoom]; }
  toScreen([x, y]) { return [this.pan[0] + x * this.zoom, this.pan[1] + y * this.zoom]; }

  fit() {
    const W = this.model?.width ?? 420; const H = this.model?.height ?? 297;
    const cw = this.canvas.clientWidth || 800; const ch = this.canvas.clientHeight || 600;
    if (cw < 20 || ch < 20) return;
    this.zoom = Math.max(0.05, Math.min((cw - 40) / W, (ch - 40) / H));
    this.pan = [(cw - W * this.zoom) / 2, (ch - H * this.zoom) / 2];
    this.fitted = true;
    this.schedule();
  }

  zoomAt(f, at = null) {
    const p = at ?? [(this.canvas.clientWidth || 800) / 2, (this.canvas.clientHeight || 600) / 2];
    const before = this.toPage(p);
    this.zoom = Math.max(0.05, Math.min(200, this.zoom * f));
    this.pan = [p[0] - before[0] * this.zoom, p[1] - before[1] * this.zoom];
    this.schedule();
  }

  /** Recomposes the page (when the document changed) and redraws the SVG. */
  render() {
    const page = this.page();
    if (!page) { this.svg.innerHTML = ''; this.message.textContent = this.t('missing'); this.message.hidden = false; return; }
    if (this.dirty || !this.model) {
      try {
        this.model = composePage(this.doc(), this.name, { lang: this.app.lang?.() ?? 'en' });
        this.message.hidden = !this.model.errors.length;
        this.message.textContent = this.model.errors.map((e) => `${this.doc().get(e.name)?.label ?? e.name}: ${e.message}`).join(' · ');
      } catch (error) { this.message.hidden = false; this.message.textContent = error.message; return; }
      this.dirty = false;
      if (!this.fitted) { this.fit(); }
    }
    const m = this.model; const z = this.zoom;
    const minW = 0.9 / z;
    const groups = new Map();
    for (const pr of m.prims) { const k = pr.owner ?? ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(pr.w != null && pr.w < minW ? { ...pr, w: minW } : pr); }
    const sel = new Set(this.app.selectedObjects?.() ?? []);
    const body = [...groups].map(([owner, list]) => `<g data-owner="${escAttr(owner)}" class="${owner === this.name ? 'pv-template' : sel.has(owner) ? 'pv-selected' : ''}">${list.map(primSvg).join('')}</g>`).join('');
    this.selKey = this.selectionKey();
    this.svg.innerHTML = `<g transform="translate(${this.pan[0]} ${this.pan[1]}) scale(${z})">`
      + `<rect class="pv-shadow" x="1.2" y="1.2" width="${m.width}" height="${m.height}"/>`
      + `<rect class="pv-paper" x="0" y="0" width="${m.width}" height="${m.height}"/>`
      + `<g class="pv-page">${body}</g><g class="pv-overlay">${this.overlay()}</g></g>`;
  }

  paintSelection() {
    const sel = new Set(this.app.selectedObjects?.() ?? []);
    for (const g of this.svg.querySelectorAll('g[data-owner]')) g.classList.toggle('pv-selected', sel.has(g.dataset.owner) && g.dataset.owner !== this.name);
  }

  /** Pick markers and the snapped point under the pointer (page mm). */
  overlay() {
    const r = 4 / this.zoom; const w = 1.5 / this.zoom;
    const mark = (p, cls) => `<circle class="${cls}" cx="${p[0]}" cy="${p[1]}" r="${r}" stroke-width="${w}"/>`;
    const out = [];
    for (const p of this.picks) for (const q of p.marks ?? [p.page]) out.push(mark(q, 'pv-pick'));
    if (this.tool?.kind === 'hatch' && this.picks.length > 1) out.push(`<polyline class="pv-pick-line" points="${this.picks.map((p) => p.page.join(',')).join(' ')}" stroke-width="${w}"/>`);
    if (this.hover) {
      if (this.hover.kind === 'line' && this.hover.pageLine) out.push(`<polyline class="pv-hover-line" points="${this.hover.pageLine.map((p) => p.join(',')).join(' ')}" stroke-width="${w * 2}"/>`);
      if (this.hover.kind === 'circle' && this.hover.pageCircle) out.push(`<circle class="pv-hover-line" cx="${this.hover.pageCircle.c[0]}" cy="${this.hover.pageCircle.c[1]}" r="${this.hover.pageCircle.r}" stroke-width="${w * 2}"/>`);
      out.push(mark(this.hover.page, this.hover.snapped ? 'pv-snap' : 'pv-free'));
    }
    return out.join('');
  }

  // ───────────────────────── tools

  /** Starts a picking tool: { kind: 'dim', type } | { kind: 'center' } | { kind: 'hatch' } | { kind: 'place', target, make, type }. */
  startTool(tool) {
    this.tool = tool; this.picks = []; this.hover = null;
    const k = tool.kind === 'dim' ? (tool.type === 'Radius' || tool.type === 'Diameter' ? 'pickCircle' : tool.type === 'Angle' ? 'pickAngle' : 'pickDistance')
      : tool.kind === 'center' ? 'pickCenter' : tool.kind === 'hatch' ? 'pickHatch' : tool.target ? 'pickTarget' : 'pickPlace';
    this.status.textContent = this.t(k);
    this.canvas.classList.add('pv-picking');
    this.canvas.focus();
    this.schedule();
  }

  endTool() {
    this.tool = null; this.picks = []; this.hover = null;
    this.status.textContent = this.t('hint');
    this.canvas.classList.remove('pv-picking');
    this.schedule();
  }

  /** What the tool wants first: 'point' | 'line' | 'circle' | 'any'. */
  wants() {
    const t = this.tool;
    if (!t) return 'any';
    if (t.kind === 'dim') return t.type === 'Radius' || t.type === 'Diameter' ? 'circle' : t.type === 'Angle' ? 'line' : 'point';
    if (t.kind === 'center') return 'circle';
    return 'point';
  }

  /** The snapped pick at a page point: { kind, frame, uv, page, ref?, points?, marks } (frame null: on the paper). */
  snap(p) {
    const m = this.model;
    if (!m) return null;
    const wants = this.wants();
    let best = null;
    const tolPage = SNAP_PX / this.zoom;
    for (const f of m.frames.values()) {
      const b = f.proj.box; const T = f.T;
      const corners = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(T.toPage);
      const x0 = Math.min(...corners.map((c) => c[0])) - tolPage; const x1 = Math.max(...corners.map((c) => c[0])) + tolPage;
      const y0 = Math.min(...corners.map((c) => c[1])) - tolPage; const y1 = Math.max(...corners.map((c) => c[1])) + tolPage;
      if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) continue;
      const uv = T.toUV(p); const tol = tolPage / f.scale;
      const cands = [];
      for (const v of f.proj.verts ?? []) { const d = dist2(uv, v.uv); if (d < tol) cands.push({ kind: 'point', uv: v.uv, ref: { obj: v.obj, sub: v.sub }, d, pri: wants === 'point' ? 0 : 2 }); }
      for (const c of f.proj.circles ?? []) { const d = Math.min(Math.abs(dist2(uv, c.c) - c.r), dist2(uv, c.c)); if (d < tol) cands.push({ kind: 'circle', uv: c.c, r: c.r, ref: { obj: c.obj, sub: c.sub }, d, pri: wants === 'circle' ? 0 : wants === 'point' ? 1 : 3 }); }
      for (const l of f.proj.lines ?? []) { const d = segmentDistance(uv, l.a, l.b); if (d < tol) cands.push({ kind: 'line', uv, points: [l.a, l.b], ref: { obj: l.obj, sub: l.sub }, d, pri: wants === 'line' ? 0 : wants === 'point' ? 3 : 2 }); }
      if (!cands.length) {
        // Lines without a model reference (e.g. a section's cut outline): their vertices and arcs.
        for (const pl of f.proj.visible) {
          if (polylineDistance(uv, pl) > tol) continue;
          const circ = wants === 'circle' ? polylineCircle(pl) : null;
          if (circ) { cands.push({ kind: 'circle', uv: circ.c, r: circ.r, points: [circ.c, [circ.c[0] + circ.r, circ.c[1]]], d: 0, pri: 1 }); continue; }
          for (const q of pl) { const d = dist2(uv, q); if (d < tol) cands.push({ kind: 'point', uv: q, d, pri: 4 }); }
          if (wants === 'line') for (let i = 0; i + 1 < pl.length; i++) { const d = segmentDistance(uv, pl[i], pl[i + 1]); if (d < tol) cands.push({ kind: 'line', uv, points: [pl[i], pl[i + 1]], d, pri: 1 }); }
        }
      }
      cands.sort((a, c) => a.pri - c.pri || a.d - c.d);
      const pick = cands[0] ?? { kind: 'point', uv, d: tol, pri: 9, free: true };
      if (!best || pick.pri < best.pri || (pick.pri === best.pri && pick.d * f.scale < best.d * best.frame.scale)) best = { ...pick, frame: f };
    }
    if (!best) return { kind: 'point', frame: null, uv: [p[0], m.height - p[1]], page: p, marks: [p], snapped: false };
    const f = best.frame;
    best.page = f.T.toPage(best.uv);
    best.marks = [best.page];
    best.snapped = !best.free;
    if (best.kind === 'line') best.pageLine = best.points.map(f.T.toPage);
    if (best.kind === 'circle') best.pageCircle = { c: f.T.toPage(best.uv), r: best.r * f.scale };
    if (best.kind === 'circle' && !best.points && !best.ref) best.points = [best.uv, [best.uv[0] + best.r, best.uv[1]]];
    return best;
  }

  async pickAt(p, e) {
    const t = this.tool;
    if (t.kind === 'place') return this.placeAt(p);
    const s = this.snap(p);
    if (!s) return;
    if (this.picks.length && (this.picks[0].frame?.name ?? null) !== (s.frame?.name ?? null)) { this.app.notify?.('info', this.t('sameView')); return; }
    if (this.picks.length && this.picks[0].frame && this.picks[0].frame.sub !== s.frame?.sub) { this.app.notify?.('info', this.t('sameView')); return; }
    this.picks.push(s);
    const frame = this.picks[0].frame;
    const view = frame?.name ?? null; const sub = frame?.sub === 'Main' ? '' : frame?.sub ?? '';
    const kinds = this.picks.map((x) => x.kind);
    if (t.kind === 'dim') {
      const type = t.type;
      let ready = false; let picks = this.picks;
      if (type === 'Radius' || type === 'Diameter') ready = kinds[0] === 'circle' || this.picks.length >= 3;
      else if (type === 'Angle') ready = kinds.filter((k) => k === 'line').length >= 2 || this.picks.length >= 3;
      else if (kinds[0] === 'line' && this.picks.length === 1) ready = !e?.shiftKey;
      else ready = this.picks.length >= 2;
      if (type === 'Angle' && ready && kinds.some((k) => k !== 'line')) picks = this.picks.map((x) => ({ ...x, ref: null, points: undefined, kind: 'point' }));
      if (!ready) { this.schedule(); return; }
      if (!view) picks = picks.map((x) => ({ ...x, ref: null }));
      // Points of picks without references (free picks, unreferenced lines): a line gives both its ends.
      const norm = picks.map((x) => (x.ref ? x : { ...x, points: x.kind === 'line' ? x.points : x.kind === 'circle' ? x.points : [x.uv] }));
      this.endTool();
      await dimensionFromPicks(this.app, type, view, sub, norm);
      return;
    }
    if (t.kind === 'center') {
      if (!view) { this.picks.pop(); return; }
      const ready = kinds[0] === 'circle' ? true : this.picks.length >= 2;
      if (!ready) { this.schedule(); return; }
      const picks = this.picks;
      this.endTool();
      await centerLineFromPicks(this.app, view, sub, picks);
      return;
    }
    if (t.kind === 'hatch') {
      if (!view) { this.picks.pop(); return; }
      if (this.picks.length > 3 && dist2(s.page, this.picks[0].page) < SNAP_PX / this.zoom) { this.picks.pop(); return this.finishHatch(); }
      this.schedule();
    }
  }

  async finishHatch() {
    if (this.tool?.kind !== 'hatch' || this.picks.length < 3) return;
    const f = this.picks[0].frame;
    const uvs = this.picks.map((x) => x.uv);
    this.endTool();
    await hatchFromPoints(this.app, f.name, f.sub === 'Main' ? '' : f.sub, uvs);
  }

  async placeAt(p) {
    const t = this.tool; const H = this.model.height;
    if (t.target && !this.picks.length) {
      const s = this.snap(p);
      this.picks.push(s);
      this.status.textContent = this.t('pickPlace');
      this.schedule();
      return;
    }
    const place = { X: p[0], Y: H - p[1] };
    if (t.target) {
      const s = this.picks[0];
      if (s.frame) Object.assign(place, { View: s.frame.name, SubView: s.frame.sub === 'Main' ? '' : s.frame.sub, Target: [s.uv[0], s.uv[1], 0] });
      else place.Target = [s.page[0], H - s.page[1], 0];
      if (t.type === 'td.leader') {
        const dx = p[0] - s.page[0]; const dy = -(p[1] - s.page[1]);
        Object.assign(place, { X: s.page[0], Y: H - s.page[1], Points: [[0, 0, 0], [dx, dy, 0], [dx + (dx >= 0 ? 12 : -12), dy, 0]] });
      }
    }
    const make = t.make;
    this.endTool();
    await make(place);
  }

  // ───────────────────────── pointer

  onDown(e) {
    this.canvas.focus();
    const sp = this.local(e); const p = this.toPage(sp);
    if (e.button === 1 || (e.button === 0 && e.altKey)) { this.startPan(e, sp); return; }
    if (e.button !== 0) return;
    if (this.tool) { this.pickAt(p, e); return; }
    const owner = this.model ? ownerAt(this.model, p, { tol: 2 / this.zoom + 0.5, skip: [this.name] }) : null;
    if (!owner) { this.app.select?.([]); this.startPan(e, sp); return; }
    const doc = this.doc(); const obj = doc.get(owner);
    if (e.shiftKey || e.ctrlKey) {
      const cur = this.app.selectedObjects?.() ?? [];
      this.app.select?.(cur.includes(owner) ? cur.filter((n) => n !== owner) : [...cur, owner]);
    } else if (!(this.app.selectedObjects?.() ?? []).includes(owner)) this.app.select?.([owner]);
    this.paintSelection();
    if (!obj) return;
    const handle = obj.type === 'td.dimension' ? this.model.handles.get(owner) : null;
    if (!MOVABLE.has(obj.type) && !handle) return;
    this.drag = { kind: handle ? 'dim' : 'move', name: owner, start: p, startProps: JSON.parse(JSON.stringify(obj.props)), handle, moved: false, pointer: e.pointerId };
    this.capture(e.pointerId, true);
  }

  capture(id, on) { try { if (on) this.canvas.setPointerCapture(id); else this.canvas.releasePointerCapture(id); } catch { /* not a live pointer */ } }

  startPan(e, sp) {
    this.drag = { kind: 'pan', start: sp, pan: [...this.pan], pointer: e.pointerId };
    this.capture(e.pointerId, true);
    this.canvas.classList.add('pv-panning');
  }

  onMove(e) {
    const sp = this.local(e); const p = this.toPage(sp);
    const d = this.drag;
    if (!d) {
      if (this.tool && this.tool.kind !== 'place') { this.hover = this.snap(p); this.schedule(); } else if (this.tool?.target && !this.picks.length) { this.hover = this.snap(p); this.schedule(); }
      return;
    }
    if (d.kind === 'pan') { this.pan = [d.pan[0] + sp[0] - d.start[0], d.pan[1] + sp[1] - d.start[1]]; this.schedule(); return; }
    const dx = p[0] - d.start[0]; const dy = p[1] - d.start[1];
    if (!d.moved && Math.hypot(dx, dy) * this.zoom < 3) return;
    const doc = this.doc();
    if (!d.moved) { d.moved = true; doc.openTransaction(d.kind === 'dim' ? 'td.dimension' : 'td.move'); d.transaction = true; }
    const o = doc.get(d.name);
    if (!o) return;
    if (d.kind === 'dim') {
      const values = dimOffsetFor(d.handle, p);
      for (const [k, v] of Object.entries(values ?? {})) doc.setProp(d.name, k, v);
    } else if (o.type === 'td.leader' && o.props.View) {
      const pts = d.startProps.Points.map((q, i) => (i === 0 ? q : [q[0] + dx, q[1] - dy, q[2] ?? 0]));
      doc.setProp(d.name, 'Points', pts);
    } else {
      doc.setProp(d.name, 'X', (Number(d.startProps.X) || 0) + dx);
      doc.setProp(d.name, 'Y', (Number(d.startProps.Y) || 0) - dy);
    }
  }

  onUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.capture(e.pointerId, false);
    this.canvas.classList.remove('pv-panning');
    if (d.transaction) {
      const doc = this.doc();
      doc.commitTransaction();
      this.app.recompute?.();
    }
  }

  async onDouble(e) {
    if (this.tool?.kind === 'hatch') { this.picks.pop(); return this.finishHatch(); }
    if (this.tool) return;
    const p = this.toPage(this.local(e));
    const owner = this.model ? ownerAt(this.model, p, { tol: 2 / this.zoom + 0.5, skip: [this.name] }) : null;
    const doc = this.doc();
    const obj = owner ? doc.get(owner) : this.page();
    if (!obj) return;
    if (obj.type === 'td.dimension') return this.editDimension(obj);
    if (obj.type === 'td.text' || obj.type === 'td.balloon' || obj.type === 'td.leader' || obj.type === 'td.symbol') return this.editText(obj);
    this.app.openTask?.(obj.name);
  }

  async editDimension(obj) {
    const f = (key, kind, label) => ({ key, kind, ko: TEXT[label][0], en: TEXT[label][1], value: obj.props[key] });
    const v = await this.app.form?.({ ko: TEXT.editDim[0], en: TEXT.editDim[1], icon: 'tdDimLength', fields: [
      f('Override', 'string', 'override'), f('Prefix', 'string', 'prefix'), f('Suffix', 'string', 'suffix'), f('Decimals', 'int', 'decimals'),
      f('Offset', 'float', 'offset'), f('TolerancePlus', 'float', 'tolPlus'), f('ToleranceMinus', 'float', 'tolMinus'),
    ] });
    if (!v) return;
    const doc = this.doc();
    this.app.transact?.('td.editDimension', () => { for (const [k, val] of Object.entries(v)) if (k in obj.props) doc.setProp(obj.name, k, val); });
    await this.app.recompute?.();
  }

  async editText(obj) {
    const multi = obj.type === 'td.text';
    const v = await this.app.form?.({ ko: TEXT.editText[0], en: TEXT.editText[1], icon: 'tdText', fields: [{ key: 'Text', kind: multi ? 'text' : 'string', rows: 5, ko: TEXT.text[0], en: TEXT.text[1], value: obj.props.Text ?? '' }] });
    if (!v) return;
    const doc = this.doc();
    this.app.transact?.('td.editText', () => doc.setProp(obj.name, 'Text', v.Text));
    await this.app.recompute?.();
  }

  onKey(e) {
    if (e.key === 'Escape') { if (this.tool) { e.preventDefault(); e.stopPropagation(); this.endTool(); } return; }
    if (e.key === 'Enter' && this.tool?.kind === 'hatch') { e.preventDefault(); this.finishHatch(); return; }
    if (e.key === '+' || e.key === '=') { this.zoomAt(1.25); e.preventDefault(); }
    if (e.key === '-') { this.zoomAt(0.8); e.preventDefault(); }
    if (e.key === 'f' || e.key === 'F') { if (!e.ctrlKey && !e.metaKey) { this.fit(); e.preventDefault(); } }
  }

  /** The app's print (Ctrl+P) prints the page while the editor is open. */
  print() { return this.app.run?.('td.print'); }
}

// ───────────────────────── pictures (print, PDF with non-Latin text)

/** The page as a PNG data URL at `dpi` (white paper). */
export async function pageImage(model, { dpi = 200, type = 'image/png', quality = 0.92 } = {}) {
  let svg = pageSvg(model);
  try { svg = embedFonts(svg) ?? svg; } catch { /* system fonts */ }
  const px = dpi / 25.4;
  const w = Math.max(1, Math.round(model.width * px)); const h = Math.max(1, Math.round(model.height * px));
  svg = svg.replace(/width="[^"]*mm" height="[^"]*mm"/, `width="${w}" height="${h}"`);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL(type, quality);
}

/** The page as a PDF of one picture page at paper size (for text the standard PDF fonts cannot write). */
export async function pagePdfRaster(model, { title = '', dpi = 200 } = {}) {
  const { pdfFromJpegs } = await import('../export/files.js');
  const url = await pageImage(model, { dpi, type: 'image/jpeg', quality: 0.92 });
  const bin = atob(url.split(',')[1]);
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  const px = dpi / 25.4;
  const PT = 72 / 25.4;
  return pdfFromJpegs([{ jpeg, width: Math.round(model.width * px), height: Math.round(model.height * px) }], { title, pageWidth: model.width * PT, pageHeight: model.height * PT });
}
