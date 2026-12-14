// The graph: every note as a dot, every link as a line, laid out by a force simulation on a
// canvas. Global (a tab of its own) or local (the current note and its neighbours, in the right
// panel or a tab). Drag a dot to move it, the background to pan, the wheel to zoom; a click opens
// the note, hovering lights up its neighbours. Settings (filters, groups, display, forces) are the
// graph settings popup's and are kept in the vault (.mymdshare/graph.json).
import { searchFiles } from '../domain/search.js';
import { stem } from '../domain/paths.js';
import { escapeHtml } from '../domain/markdown.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const GRAPH_DEFAULTS = {
  search: '', showTags: false, showAttachments: false, existingOnly: true, showOrphans: true,
  showArrows: false, textFade: 0.6, nodeSize: 1, linkThickness: 1,
  centerForce: 0.5, repelForce: 10, linkForce: 1, linkDistance: 250,
  groups: [], depth: 1, localIncoming: true, localOutgoing: true, localNeighbors: false,
};

const GROUP_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#30a46c', '#0090ff', '#8e4ec6', '#d6409f', '#12a594'];

export const normalizeGraphSettings = (raw) => ({ ...GRAPH_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}), groups: Array.isArray(raw?.groups) ? raw.groups.filter((g) => g && typeof g.query === 'string') : [] });

export class GraphView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = state.local ? 'localgraph' : 'graph';
    this.local = Boolean(state.local);
    this.path = state.path ?? null;
    this.el = document.createElement('div');
    this.el.className = `view graph-view${this.local ? ' local' : ''}`;
    this.el.innerHTML = `<canvas class="graph-canvas"></canvas>
      <div class="graph-controls">
        <button class="icon-button" data-graph="settings" title="${escapeHtml(t('graph.settings'))}">${icon('gear')}</button>
        <button class="icon-button" data-graph="fit" title="${escapeHtml(t('graph.fit'))}">${icon('zoomFit')}</button>
        <button class="icon-button" data-graph="animate" title="${escapeHtml(t('graph.animate'))}">${icon('play')}</button>
      </div>
      <div class="graph-empty" hidden>${icon('graph')}<span>${escapeHtml(t('graph.empty'))}</span></div>`;
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.nodes = [];
    this.links = [];
    this.byId = new Map();
    this.view = { x: 0, y: 0, k: 1 };
    this.alpha = 1;
    this.hover = null;
    this.raf = 0;
    this.fitted = false;
    this.bind();
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(this.el);
  }

  title() { return this.local ? t('graph.localTitle', { name: this.path ? stem(this.path) : '' }) : t('graph.title'); }
  icon() { return this.local ? 'graphLocal' : 'graph'; }
  state() { return { type: this.type, path: this.path, local: this.local }; }
  async load() { this.rebuild(); }

  settings() { return normalizeGraphSettings(this.app.session?.config.graph); }

  /** Recomputes nodes and links from the index, keeping the places of dots that stay. */
  rebuild() {
    const session = this.app.session;
    if (!session) return;
    const s = this.settings();
    let allowed = null;
    if (s.search.trim()) {
      const files = session.index.allFiles.map((p) => ({ path: p, text: session.index.texts.get(p) ?? '', meta: session.index.meta.get(p) }));
      try { allowed = new Set(searchFiles(s.search, files, { limit: 100000 }).map((r) => r.path)); } catch { allowed = null; }
    }
    const data = session.index.graph({
      tags: s.showTags, attachments: s.showAttachments, unresolved: !s.existingOnly, orphans: s.showOrphans,
      filter: allowed ? (p) => allowed.has(p) || p === this.path : null,
      local: this.local && this.path ? { path: this.path, depth: s.depth } : null,
    });
    let links = data.links;
    if (this.local && this.path) {
      links = links.filter((l) => {
        const direct = l.source === this.path || l.target === this.path;
        if (!direct) return s.localNeighbors;
        return (l.source === this.path && s.localOutgoing) || (l.target === this.path && s.localIncoming);
      });
      const keep = new Set([this.path, ...links.flatMap((l) => [l.source, l.target])]);
      data.nodes = data.nodes.filter((n) => keep.has(n.id));
    }
    const groups = s.groups.map((g, i) => {
      let set = null;
      try {
        const files = session.index.allFiles.map((p) => ({ path: p, text: session.index.texts.get(p) ?? '', meta: session.index.meta.get(p) }));
        set = new Set(searchFiles(g.query, files, { limit: 100000 }).map((r) => r.path));
      } catch { set = new Set(); }
      return { set, color: g.color || GROUP_COLORS[i % GROUP_COLORS.length] };
    });
    const old = this.byId;
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 400;
    this.nodes = data.nodes.map((n) => {
      const prev = old.get(n.id);
      const angle = Math.random() * Math.PI * 2;
      const r = 50 + Math.random() * Math.min(w, h) * 0.4;
      return {
        ...n, x: prev?.x ?? Math.cos(angle) * r, y: prev?.y ?? Math.sin(angle) * r, vx: 0, vy: 0, fixed: prev?.fixed ?? false,
        color: groups.find((g) => g.set.has(n.id))?.color ?? null,
      };
    });
    this.byId = new Map(this.nodes.map((n) => [n.id, n]));
    this.links = links.map((l) => ({ source: this.byId.get(l.source), target: this.byId.get(l.target) })).filter((l) => l.source && l.target);
    for (const n of this.nodes) n.degree = 0;
    for (const l of this.links) { l.source.degree++; l.target.degree++; }
    this.el.querySelector('.graph-empty').hidden = this.nodes.length > 0;
    this.alpha = Math.max(this.alpha, 0.8);
    this.start();
  }

  setPath(path) {
    if (path === this.path) return;
    this.path = path;
    this.fitted = false;
    this.rebuild();
  }

  // ───────────────────────── simulation

  start() { if (!this.raf) this.raf = (this.el.ownerDocument.defaultView ?? window).requestAnimationFrame(() => this.frame()); }

  /** Moved to another window (workspace.js): its own frame clock and size watcher. */
  adopted() {
    const win = this.el.ownerDocument.defaultView ?? window;
    this.resizer.disconnect();
    this.resizer = new win.ResizeObserver(() => this.resize());
    this.resizer.observe(this.el);
    this.raf = 0;
    this.resize();
    this.start();
  }

  frame() {
    this.raf = 0;
    if (!this.el.isConnected) return;
    if (this.alpha > 0.005) { this.tick(); this.alpha *= 0.985; }
    if (!this.fitted && this.alpha < 0.35) { this.fit(); this.fitted = true; }
    this.draw();
    if (this.alpha > 0.005 || this.dragging) this.start();
  }

  tick() {
    const s = this.settings();
    const nodes = this.nodes;
    const a = this.alpha;
    const repel = s.repelForce * 120;
    // Repulsion between all dots (grid buckets keep large vaults fast).
    const cell = 160;
    const grid = new Map();
    for (const n of nodes) {
      const key = `${Math.floor(n.x / cell)},${Math.floor(n.y / cell)}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(n);
    }
    for (const n of nodes) {
      const cx = Math.floor(n.x / cell);
      const cy = Math.floor(n.y / cell);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          for (const m of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (m === n) continue;
            let x = n.x - m.x;
            let y = n.y - m.y;
            let d2 = x * x + y * y;
            if (d2 < 1) { x = Math.random() - 0.5; y = Math.random() - 0.5; d2 = 1; }
            const f = (repel / d2) * a;
            n.vx += x * f * 0.05;
            n.vy += y * f * 0.05;
          }
        }
      }
    }
    const dist = s.linkDistance * 0.4;
    for (const l of this.links) {
      const x = l.target.x - l.source.x;
      const y = l.target.y - l.source.y;
      const d = Math.sqrt(x * x + y * y) || 1;
      const f = ((d - dist) / d) * 0.05 * s.linkForce * a;
      l.source.vx += x * f; l.source.vy += y * f;
      l.target.vx -= x * f; l.target.vy -= y * f;
    }
    const c = s.centerForce * 0.02 * a;
    for (const n of nodes) {
      n.vx -= n.x * c;
      n.vy -= n.y * c;
      if (n.fixed) { n.vx = 0; n.vy = 0; continue; }
      n.vx *= 0.6;
      n.vy *= 0.6;
      n.x += Math.max(-40, Math.min(40, n.vx));
      n.y += Math.max(-40, Math.min(40, n.vy));
    }
  }

  // ───────────────────────── drawing

  resize() {
    const dpr = globalThis.devicePixelRatio || 1;
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    if (!w || !h) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.draw();
  }

  radius(n) { return (3 + Math.sqrt(n.degree) * 1.6) * this.settings().nodeSize; }

  colors() {
    const style = getComputedStyle(this.el);
    const v = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return { node: v('--graph-node', '#8a8f98'), tag: v('--graph-tag', '#30a46c'), attachment: v('--graph-attachment', '#ffc53d'), unresolved: v('--graph-unresolved', '#b0b4ba'), focus: v('--accent', '#0090ff'), line: v('--graph-line', 'rgba(128,128,128,.35)'), text: v('--text', '#222') };
  }

  draw() {
    const ctx = this.ctx;
    const dpr = globalThis.devicePixelRatio || 1;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!w) return;
    const s = this.settings();
    const c = this.colors();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr * this.view.k, 0, 0, dpr * this.view.k, w / 2 + this.view.x * dpr, h / 2 + this.view.y * dpr);
    const lit = this.hover ? new Set([this.hover, ...this.links.filter((l) => l.source === this.hover || l.target === this.hover).flatMap((l) => [l.source, l.target])]) : null;
    ctx.lineWidth = s.linkThickness / this.view.k;
    for (const l of this.links) {
      const on = lit && (l.source === this.hover || l.target === this.hover);
      ctx.strokeStyle = on ? c.focus : c.line;
      ctx.globalAlpha = lit && !on ? 0.25 : 1;
      ctx.beginPath();
      ctx.moveTo(l.source.x, l.source.y);
      ctx.lineTo(l.target.x, l.target.y);
      ctx.stroke();
      if (s.showArrows) {
        const r = this.radius(l.target) + 2;
        const ang = Math.atan2(l.target.y - l.source.y, l.target.x - l.source.x);
        const tx = l.target.x - Math.cos(ang) * r;
        const ty = l.target.y - Math.sin(ang) * r;
        const size = 6 / Math.sqrt(this.view.k);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(ang - 0.4) * size, ty - Math.sin(ang - 0.4) * size);
        ctx.lineTo(tx - Math.cos(ang + 0.4) * size, ty - Math.sin(ang + 0.4) * size);
        ctx.fill();
      }
    }
    const showText = this.view.k >= s.textFade;
    ctx.font = `${12 / Math.max(0.6, this.view.k)}px ${getComputedStyle(this.el).fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const n of this.nodes) {
      const r = this.radius(n);
      const dim = lit && !lit.has(n);
      ctx.globalAlpha = dim ? 0.25 : 1;
      ctx.fillStyle = n.id === this.path || n === this.hover ? c.focus : n.color ?? (n.kind === 'tag' ? c.tag : n.kind === 'attachment' ? c.attachment : n.kind === 'unresolved' ? c.unresolved : c.node);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (n.kind === 'canvas') { ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1.5 / this.view.k; ctx.strokeRect(n.x - r - 2, n.y - r - 2, (r + 2) * 2, (r + 2) * 2); }
      if (showText || n === this.hover || (lit && lit.has(n))) {
        ctx.fillStyle = c.text;
        ctx.globalAlpha = dim ? 0.3 : Math.min(1, showText ? (this.view.k - s.textFade) * 3 + 0.3 : 1);
        ctx.fillText(n.label, n.x, n.y + r + 3);
      }
    }
    ctx.globalAlpha = 1;
  }

  fit() {
    if (!this.nodes.length) return;
    const xs = this.nodes.map((n) => n.x);
    const ys = this.nodes.map((n) => n.y);
    const minX = Math.min(...xs); const maxX = Math.max(...xs);
    const minY = Math.min(...ys); const maxY = Math.max(...ys);
    const w = this.el.clientWidth || 600;
    const h = this.el.clientHeight || 400;
    const k = Math.max(0.1, Math.min(2.5, Math.min(w / (maxX - minX + 120), h / (maxY - minY + 120))));
    this.view = { k, x: -((minX + maxX) / 2) * k, y: -((minY + maxY) / 2) * k };
    this.draw();
  }

  // ───────────────────────── pointer

  toWorld(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - r.width / 2 - this.view.x) / this.view.k, y: (clientY - r.top - r.height / 2 - this.view.y) / this.view.k };
  }

  nodeAt(clientX, clientY) {
    const p = this.toWorld(clientX, clientY);
    let best = null;
    let bestD = Infinity;
    for (const n of this.nodes) {
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d < this.radius(n) + 6 / this.view.k && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }

  bind() {
    const canvas = this.canvas;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const mx = e.clientX - r.left - r.width / 2;
      const my = e.clientY - r.top - r.height / 2;
      const k = Math.max(0.05, Math.min(8, this.view.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      this.view.x = mx - ((mx - this.view.x) * k) / this.view.k;
      this.view.y = my - ((my - this.view.y) * k) / this.view.k;
      this.view.k = k;
      this.draw();
    }, { passive: false });
    canvas.addEventListener('pointermove', (e) => {
      if (this.dragging) return;
      const n = this.nodeAt(e.clientX, e.clientY);
      if (n !== this.hover) {
        this.hover = n;
        canvas.style.cursor = n ? 'pointer' : 'grab';
        canvas.title = n ? n.label : '';
        this.draw();
        if (n && (n.kind === 'note') && !this.local) this.app.hoverPreview?.(n.id, '', null, e, { fromGraph: true, x: e.clientX, y: e.clientY });
      }
    });
    canvas.addEventListener('pointerleave', () => { if (!this.dragging && this.hover) { this.hover = null; this.draw(); } });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const n = this.nodeAt(e.clientX, e.clientY);
      const start = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
      let moved = false;
      canvas.setPointerCapture(e.pointerId);
      this.dragging = true;
      const move = (ev) => {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 3) moved = true;
        if (n) { const p = this.toWorld(ev.clientX, ev.clientY); n.x = p.x; n.y = p.y; n.fixed = true; this.alpha = Math.max(this.alpha, 0.3); this.start(); } else {
          this.view.x = start.vx + ev.clientX - start.x;
          this.view.y = start.vy + ev.clientY - start.y;
          this.draw();
        }
      };
      const up = (ev) => {
        canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up);
        this.dragging = false;
        if (n) n.fixed = false;
        if (!moved && n) this.open(n, ev);
      };
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
    });
    canvas.addEventListener('contextmenu', (e) => {
      const n = this.nodeAt(e.clientX, e.clientY);
      if (n && n.kind !== 'tag' && n.kind !== 'unresolved') { e.preventDefault(); this.app.contextMenu(e, 'file', { path: n.id }); }
    });
    this.el.querySelector('.graph-controls').addEventListener('click', (e) => {
      const b = e.target.closest('[data-graph]');
      if (!b) return;
      if (b.dataset.graph === 'settings') this.app.openGraphSettings(this.local);
      else if (b.dataset.graph === 'fit') this.fit();
      else { for (const n of this.nodes) { n.x *= 0.2 + Math.random() * 0.2; n.y *= 0.2 + Math.random() * 0.2; } this.alpha = 1; this.fitted = false; this.start(); }
    });
  }

  open(n, e) {
    if (n.kind === 'tag') { this.app.searchTag(n.label.replace(/^#/, '')); return; }
    if (n.kind === 'unresolved') { this.app.openLink(n.label, this.path ?? '', { newLeaf: false }); return; }
    this.app.openFile(n.id, { newLeaf: e.ctrlKey || e.metaKey });
  }

  vaultChanged() { this.rebuild(); }
  settingsChanged() { this.rebuild(); }
  destroy() { (this.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(this.raf); this.resizer.disconnect(); this.el.remove(); }
  focus() {}
}
