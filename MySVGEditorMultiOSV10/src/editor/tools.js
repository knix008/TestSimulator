// The tools of the toolbox. Each is { id, cursor, down, drag, up, move, dblclick, key, overlay,
// showsHandles, hoverTargets }: the canvas calls them with itself, the pointer event and the
// viewport point. They draw by asking the app for new elements (canvas.hooks.newElement) and
// report a finished change with canvas.changed(label) — that is one undo step.
import { apply, invert, multiply, compose, translate, scaleAt, rotate, matrix, rectFromPoints, snapAngle, angleOf, dist, fmt, contains, intersects, distToSegment, rectCenter, unionRect } from './geom.js';
import { toNodes, nodesToPath, nodeSegments, nearestSegment, insertNode, deleteNodes, setNodeKind, fromNodes, serialize, transformSegments, freehandPath, starPoints, roundedPolygon, pointsString, spiralPath, smoothThrough, cubicPoint, polyPath, nodeKind } from './pathdata.js';
import { docMatrix, parentMatrix, localMatrix, docBounds, transformElements, applyMatrixOnly, toPath, shapeSegments, duplicate, boundsOf, setTextLines, textLines } from './ops.js';
import { isGraphic, isLayer, effectivelyLocked, effectivelyHidden, byId, refId, uniqueId } from './svgdoc.js';
import { shapePath, arcPath, tableParts, edgePoint, connectorPath } from './shapes.js';
import { routeConnector } from './connectors.js';
import { paintOf, ownStyle, setStyle, computedStyle, ownGradient, makeGradient, setMarker } from './style.js';

const n2 = (v) => (Math.round(v * 100) / 100).toString();
const near = (a, b, r = 7) => Math.abs(a.x - b.x) <= r && Math.abs(a.y - b.y) <= r;
const SVGNS = 'http://www.w3.org/2000/svg';

// ───────────────────────── select (move, scale, rotate, skew)

export const selectTool = {
  id: 'select',
  cursor: 'default',
  showsHandles: true,
  hoverTargets: true,
  activate(c) { this.state = null; c.rotationCenter = null; },
  cancel(c) {
    if (this.state?.originals) for (const [el, t] of this.state.originals) { if (t) el.setAttribute('transform', t); else el.removeAttribute('transform'); }
    this.state = null;
    c.renderOverlay();
  },
  cursorAt(c, p) {
    const h = c.handleAt(p);
    if (!h) return null;
    if (h.kind === 'scale') return { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }[h.id];
    if (h.kind === 'rotate') return 'alias';
    if (h.kind === 'skew') return h.id === 'n' || h.id === 's' ? 'ew-resize' : 'ns-resize';
    return 'move';
  },
  down(c, e, p) {
    const start = c.fromView(p);
    const h = c.handleAt(p);
    const sel = c.selection;
    if (h) {
      const box = c.selectionBounds();
      if (h.kind === 'center') { this.state = { kind: 'center', start }; return; }
      this.state = { kind: h.kind, handle: h.id, start, box, originals: sel.map((el) => [el, el.getAttribute('transform')]), targets: c.snapTargets(sel) };
      return;
    }
    let target = c.hitTest(p, { deep: c.deepPick(e.ctrlKey || e.metaKey) });
    // Alt: the next object under the pointer (below the one selected there).
    if (e.altKey) {
      const all = c.hitTest(p, { deep: c.deepPick(e.ctrlKey || e.metaKey), all: true });
      const at = all.findIndex((el) => sel.includes(el));
      target = all.length ? all[(at + 1) % all.length] : null;
      if (target) { c.select([target]); this.state = null; return; }
    }
    if (target) {
      const wasSelected = sel.includes(target);
      if (e.shiftKey) {
        c.select(wasSelected ? sel.filter((el) => el !== target) : [...sel, target]);
        this.state = null;
        return;
      }
      if (!wasSelected) c.select([target]);
      const els = c.selection;
      this.state = { kind: 'move', start, moved: false, wasSelected, box: c.selectionBounds(), originals: els.map((el) => [el, el.getAttribute('transform')]), targets: null };
      return;
    }
    this.state = { kind: 'band', start, now: start, add: e.shiftKey, touch: e.altKey };
  },
  drag(c, e, p) {
    const st = this.state;
    if (!st) return;
    const now = c.fromView(p);
    if (st.kind === 'band') { st.now = now; c.renderOverlay(); return; }
    if (st.kind === 'center') { c.rotationCenter = c.snapPoint(now); c.renderOverlay(); return; }
    const els = st.originals.map(([el]) => el);
    const T = this.matrixFor(c, e, st, now);
    if (!T) return;
    st.T = T;
    for (const [el, t] of st.originals) {
      if (t) el.setAttribute('transform', t); else el.removeAttribute('transform');
    }
    for (const el of els) {
      const P = parentMatrix(el, c.svg);
      applyMatrixOnly(el, compose(invert(P), T, P, localMatrix(el)));
    }
    c.renderOverlay();
    c.drawRulers();
    c.hooks.onLive?.();
  },
  matrixFor(c, e, st, now) {
    const box = st.box;
    if (!box) return null;
    if (st.kind === 'move') {
      let dx = now.x - st.start.x;
      let dy = now.y - st.start.y;
      if (!st.moved && Math.hypot(dx, dy) * c.scale < 3) return null;
      st.moved = true;
      if (e.ctrlKey || e.metaKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      st.targets ??= c.snapTargets(st.originals.map(([el]) => el));
      ({ dx, dy } = c.snapBox(box, dx, dy, st.targets));
      st.label = 'move';
      return translate(dx, dy);
    }
    if (st.kind === 'scale') {
      const id = st.handle;
      const fromCenter = e.altKey;
      const ax = id.includes('w') ? box.x + box.width : id.includes('e') ? box.x : box.x + box.width / 2;
      const ay = id.includes('n') ? box.y + box.height : id.includes('s') ? box.y : box.y + box.height / 2;
      const anchor = fromCenter ? rectCenter(box) : { x: ax, y: ay };
      const p = c.snapPoint(now, { targets: st.targets });
      const hx = id.includes('w') ? box.x : id.includes('e') ? box.x + box.width : null;
      const hy = id.includes('n') ? box.y : id.includes('s') ? box.y + box.height : null;
      let sx = hx === null || !box.width ? 1 : (p.x - anchor.x) / (hx - anchor.x || 1);
      let sy = hy === null || !box.height ? 1 : (p.y - anchor.y) / (hy - anchor.y || 1);
      if (e.shiftKey || e.ctrlKey || this.lockRatio) {
        if (hx === null) sx = Math.sign(sx || 1) * Math.abs(sy);
        else if (hy === null) sy = Math.sign(sy || 1) * Math.abs(sx);
        else { const k = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * k; sy = Math.sign(sy || 1) * k; }
      }
      if (!Number.isFinite(sx) || Math.abs(sx) < 1e-4) sx = 1e-4 * Math.sign(sx || 1);
      if (!Number.isFinite(sy) || Math.abs(sy) < 1e-4) sy = 1e-4 * Math.sign(sy || 1);
      st.label = 'scale';
      return scaleAt(sx, sy, anchor.x, anchor.y);
    }
    if (st.kind === 'rotate') {
      const center = c.rotationCenter ?? rectCenter(box);
      let a = angleOf(center, now) - angleOf(center, st.start);
      if (e.ctrlKey || e.shiftKey) a = Math.round(a / 15) * 15;
      st.label = 'rotate';
      st.angle = a;
      return rotate(a, center.x, center.y);
    }
    if (st.kind === 'skew') {
      const id = st.handle;
      st.label = 'skew';
      if (id === 'n' || id === 's') {
        const yb = id === 'n' ? box.y + box.height : box.y;
        const k = (id === 'n' ? -1 : 1) * (now.x - st.start.x) / (box.height || 1);
        const kk = e.ctrlKey ? Math.tan(Math.round(Math.atan(k) * 180 / Math.PI / 15) * 15 * Math.PI / 180) : k;
        return compose(translate(box.x, yb), matrix(1, 0, kk, 1, 0, 0), translate(-box.x, -yb));
      }
      const xa = id === 'w' ? box.x + box.width : box.x;
      const k = (id === 'w' ? -1 : 1) * (now.y - st.start.y) / (box.width || 1);
      const kk = e.ctrlKey ? Math.tan(Math.round(Math.atan(k) * 180 / Math.PI / 15) * 15 * Math.PI / 180) : k;
      return compose(translate(xa, box.y), matrix(1, kk, 0, 1, 0, 0), translate(-xa, -box.y));
    }
    return null;
  },
  up(c, e) {
    const st = this.state;
    this.state = null;
    if (!st) return;
    if (st.kind === 'band') {
      const r = rectFromPoints(st.start, st.now);
      if (r.width * c.scale < 2 && r.height * c.scale < 2) { if (!st.add) c.select([]); return; }
      let pool = c.doc.context && c.doc.context !== c.svg && c.doc.context.isConnected ? [...c.doc.context.children].filter(isGraphic) : c.drawables();
      // Selecting inside groups: the band takes the elements themselves, not their groups.
      if (c.deepPick(false)) pool = pool.flatMap(function leaves(el) { return (el.localName === 'g' || el.localName === 'a') && !isLayer(el) ? [...el.children].filter(isGraphic).flatMap(leaves) : [el]; });
      const hits = pool.filter((el) => !effectivelyLocked(el, c.svg) && !effectivelyHidden(el, c.svg)).filter((el) => { const b = docBounds(el, c.svg); return b && (st.touch ? intersects(r, b) : contains(r, b)); });
      c.select(st.add ? [...new Set([...c.selection, ...hits])] : hits);
      return;
    }
    if (st.kind === 'center') return;
    if (st.kind === 'move' && !st.moved) {
      // A click on what was selected already: scale handles ↔ rotate handles.
      if (st.wasSelected) { c.handleMode = c.handleMode === 'scale' ? 'rotate' : 'scale'; c.renderOverlay(); }
      return;
    }
    if (!st.T) return;
    // The final change, written the way the preferences ask (into the geometry where exact).
    for (const [el, t] of st.originals) { if (t) el.setAttribute('transform', t); else el.removeAttribute('transform'); }
    transformElements(st.originals.map(([el]) => el), st.T, c.svg, c.hooks.transformOptions());
    if (st.kind === 'rotate' && c.rotationCenter) c.rotationCenter = apply(st.T, c.rotationCenter);
    c.changed(st.label ?? 'transform');
  },
  dblclick(c, e, p) {
    const target = c.hitTest(p, { deep: false });
    if (!target) { if (c.doc.context && !isLayer(c.doc.context)) c.hooks.exitGroup(); return; }
    if (target.localName === 'g' || target.localName === 'a') { c.hooks.enterGroup(target); return; }
    if (target.localName === 'text') { c.hooks.editText(target, false); return; }
    if (shapeSegments(target)) { c.select([target]); c.hooks.setTool('node'); }
  },
  overlay(c) {
    const st = this.state;
    if (!st) return '';
    if (st.kind === 'band') {
      const a = c.toView(st.start);
      const b = c.toView(st.now);
      const r = rectFromPoints(a, b);
      return `<rect class="ov-band ${st.touch ? 'touch' : ''}" x="${n2(r.x)}" y="${n2(r.y)}" width="${n2(r.width)}" height="${n2(r.height)}"/>`;
    }
    if (st.kind === 'rotate' && st.angle !== undefined) {
      const center = c.toView(c.rotationCenter ?? rectCenter(st.box));
      return `<text class="ov-label" x="${n2(center.x + 12)}" y="${n2(center.y - 12)}">${fmt(st.angle, 1)}°</text>`;
    }
    return '';
  },
};

// ───────────────────────── node editing

export const nodeTool = {
  id: 'node',
  cursor: 'default',
  hidesSelection: true,
  hoverTargets: true,
  activate(c) {
    this.picked = new Set();
    this.state = null;
    this.load(c);
  },
  cancel() { this.state = null; },
  /** The element being edited: the first selected shape. */
  target(c) { return c.selection.find((el) => el.isConnected && shapeSegments(el)) ?? null; },
  load(c) {
    const el = this.target(c);
    this.el = el;
    this.subs = el ? toNodes(serialize(shapeSegments(el), 6)) : [];
    if (!el) this.picked = new Set();
  },
  /** Makes the target a <path> (on the first edit of a shape). */
  ensurePath(c) {
    if (this.el.localName === 'path') return;
    const path = toPath(this.el, c.svg, c.hooks.transformOptions().precision);
    c.selection.splice(c.selection.indexOf(this.el), 1, path);
    this.el = path;
    c.hooks.notify?.('info', 'convertedToPath');
  },
  write(c) {
    this.el.setAttribute('d', nodesToPath(this.subs, c.hooks.transformOptions().precision));
  },
  key: (sub, i) => `${sub}:${i}`,
  nodeAt(c, p) {
    if (!this.el) return null;
    const m = c.elementToView(this.el);
    for (let si = this.subs.length - 1; si >= 0; si -= 1) {
      const nodes = this.subs[si].nodes;
      for (let i = nodes.length - 1; i >= 0; i -= 1) if (near(apply(m, nodes[i]), p, 6)) return { sub: si, index: i };
    }
    return null;
  },
  handleAt(c, p) {
    if (!this.el) return null;
    const m = c.elementToView(this.el);
    for (const key of this.visibleHandles()) {
      const [si, i, side] = key;
      const node = this.subs[si]?.nodes[i];
      const h = node?.[side];
      if (h && near(apply(m, h), p, 5)) return { sub: si, index: i, side };
    }
    return null;
  },
  /** Handles of the picked nodes and the near handles of their neighbours. */
  visibleHandles() {
    const out = [];
    for (const k of this.picked) {
      const [si, i] = k.split(':').map(Number);
      const sub = this.subs[si];
      if (!sub) continue;
      const n = sub.nodes.length;
      out.push([si, i, 'hin'], [si, i, 'hout']);
      const prev = sub.closed ? (i - 1 + n) % n : i - 1;
      const next = sub.closed ? (i + 1) % n : i + 1;
      if (prev >= 0 && prev < n) out.push([si, prev, 'hout']);
      if (next >= 0 && next < n) out.push([si, next, 'hin']);
    }
    return out;
  },
  cursorAt(c, p) { return this.nodeAt(c, p) || this.handleAt(c, p) ? 'pointer' : null; },
  down(c, e, p) {
    const docP = c.fromView(p);
    if (this.el && !this.el.isConnected) this.load(c);
    const h = this.handleAt(c, p);
    if (h) { this.state = { kind: 'handle', ...h, moved: false }; return; }
    const hit = this.nodeAt(c, p);
    if (hit) {
      const k = this.key(hit.sub, hit.index);
      if (e.shiftKey) { if (this.picked.has(k)) this.picked.delete(k); else this.picked.add(k); } else if (!this.picked.has(k)) this.picked = new Set([k]);
      this.state = { kind: 'nodes', start: docP, base: this.snapshot(), moved: false };
      c.renderOverlay();
      c.hooks.onSelection?.();
      return;
    }
    // A segment: its two nodes move together.
    if (this.el) {
      const local = apply(invert(docMatrix(this.el, c.svg)), docP);
      const seg = nearestSegment(this.subs, local);
      const m = c.elementToView(this.el);
      if (seg) {
        const sub = this.subs[seg.sub];
        const q = apply(m, cubicPoint(...nodeSegments([sub]).find((s) => s.index === seg.index).pts, seg.t));
        if (dist(q, p) < 6) {
          const nextIndex = (seg.index + 1) % sub.nodes.length;
          if (!e.shiftKey) this.picked = new Set();
          this.picked.add(this.key(seg.sub, seg.index));
          this.picked.add(this.key(seg.sub, nextIndex));
          this.state = { kind: 'nodes', start: docP, base: this.snapshot(), moved: false, segment: seg };
          c.renderOverlay();
          return;
        }
      }
    }
    const other = c.hitTest(p, { deep: true });
    if (other && other !== this.el && shapeSegments(other)) {
      c.select([other]);
      this.load(c);
      this.picked = new Set();
      c.renderOverlay();
      return;
    }
    this.state = { kind: 'band', start: docP, now: docP, add: e.shiftKey };
  },
  snapshot() { return this.subs.map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => ({ ...n, hin: n.hin && { ...n.hin }, hout: n.hout && { ...n.hout } })) })); },
  drag(c, e, p) {
    const st = this.state;
    if (!st) return;
    const docP = c.fromView(p);
    if (st.kind === 'band') { st.now = docP; c.renderOverlay(); return; }
    const inv = invert(docMatrix(this.el, c.svg));
    if (st.kind === 'handle') {
      if (!st.moved) { this.ensurePath(c); st.moved = true; }
      const node = this.subs[st.sub].nodes[st.index];
      let local = apply(inv, c.snapPoint(docP, { exclude: [this.el] }));
      if (e.ctrlKey) {
        // Along the handle's line only.
        const dir = node[st.side];
        const ang = Math.atan2(dir.y - node.y, dir.x - node.x);
        const l = (local.x - node.x) * Math.cos(ang) + (local.y - node.y) * Math.sin(ang);
        local = { x: node.x + Math.cos(ang) * l, y: node.y + Math.sin(ang) * l };
      }
      node[st.side] = local;
      const other = st.side === 'hin' ? 'hout' : 'hin';
      const kind = e.shiftKey ? 'corner' : node.kind;
      if (node[other] && (kind === 'smooth' || kind === 'symmetric')) {
        const vx = node.x - local.x;
        const vy = node.y - local.y;
        const len = Math.hypot(vx, vy) || 1;
        const l = kind === 'symmetric' ? len : Math.hypot(node[other].x - node.x, node[other].y - node.y);
        node[other] = { x: node.x + (vx / len) * l, y: node.y + (vy / len) * l };
      } else if (e.shiftKey) node.kind = 'corner';
      this.write(c);
      c.renderOverlay();
      return;
    }
    if (st.kind === 'nodes') {
      let d = { x: docP.x - st.start.x, y: docP.y - st.start.y };
      if (!st.moved && Math.hypot(d.x, d.y) * c.scale < 2) return;
      if (!st.moved) { this.ensurePath(c); st.moved = true; }
      if (e.ctrlKey) { if (Math.abs(d.x) > Math.abs(d.y)) d.y = 0; else d.x = 0; }
      // Snap the first picked node.
      const first = [...this.picked][0];
      if (first) {
        const [si, i] = first.split(':').map(Number);
        const base = st.base[si]?.nodes[i];
        if (base) {
          const at = apply(docMatrix(this.el, c.svg), base);
          const snapped = c.snapPoint({ x: at.x + d.x, y: at.y + d.y }, { exclude: [this.el] });
          d = { x: snapped.x - at.x, y: snapped.y - at.y };
        }
      }
      const m = docMatrix(this.el, c.svg);
      const localDelta = (pt) => apply(inv, { x: apply(m, pt).x + d.x, y: apply(m, pt).y + d.y });
      this.subs = st.base.map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => ({ ...n, hin: n.hin && { ...n.hin }, hout: n.hout && { ...n.hout } })) }));
      for (const k of this.picked) {
        const [si, i] = k.split(':').map(Number);
        const node = this.subs[si]?.nodes[i];
        if (!node) continue;
        const moved = localDelta(node);
        const dx = moved.x - node.x;
        const dy = moved.y - node.y;
        node.x += dx; node.y += dy;
        if (node.hin) node.hin = { x: node.hin.x + dx, y: node.hin.y + dy };
        if (node.hout) node.hout = { x: node.hout.x + dx, y: node.hout.y + dy };
      }
      this.write(c);
      c.renderOverlay();
    }
  },
  up(c) {
    const st = this.state;
    this.state = null;
    if (!st) return;
    if (st.kind === 'band') {
      const r = rectFromPoints(st.start, st.now);
      if (r.width * c.scale < 2 && r.height * c.scale < 2) {
        if (!st.add) { this.picked = new Set(); c.renderOverlay(); }
        return;
      }
      if (!this.el) return;
      const m = docMatrix(this.el, c.svg);
      if (!st.add) this.picked = new Set();
      this.subs.forEach((sub, si) => sub.nodes.forEach((n, i) => { const q = apply(m, n); if (q.x >= r.x && q.x <= r.x + r.width && q.y >= r.y && q.y <= r.y + r.height) this.picked.add(this.key(si, i)); }));
      c.renderOverlay();
      c.hooks.onSelection?.();
      return;
    }
    if (st.moved) c.changed('editNodes');
  },
  dblclick(c, e, p) {
    if (!this.el) return;
    const hit = this.nodeAt(c, p);
    if (hit) {
      // A double click on a node: corner ↔ smooth.
      this.ensurePath(c);
      const sub = this.subs[hit.sub];
      const node = sub.nodes[hit.index];
      const n = sub.nodes.length;
      const prev = sub.nodes[sub.closed ? (hit.index - 1 + n) % n : hit.index - 1];
      const next = sub.nodes[sub.closed ? (hit.index + 1) % n : hit.index + 1];
      if (node.kind === 'corner') setNodeKind(node, 'smooth', prev, next); else { node.hin = null; node.hout = null; node.kind = 'corner'; }
      this.write(c);
      c.changed('nodeType');
      return;
    }
    const local = apply(invert(docMatrix(this.el, c.svg)), c.fromView(p));
    const seg = nearestSegment(this.subs, local);
    if (seg && seg.distance * Math.sqrt(Math.abs(c.elementToView(this.el).a * c.elementToView(this.el).d)) < 8) {
      this.ensurePath(c);
      const index = insertNode(this.subs, seg.sub, seg.index, seg.t);
      this.picked = new Set([this.key(seg.sub, index)]);
      this.write(c);
      c.changed('addNode');
    }
  },
  /** Commands of the tool bar (and keys): node types, segments, add, delete, join, break. */
  command(c, id) {
    if (!this.el) return false;
    const picked = [...this.picked].map((k) => k.split(':').map(Number)).filter(([si, i]) => this.subs[si]?.nodes[i]);
    if (id === 'selectAll') { this.picked = new Set(); this.subs.forEach((s, si) => s.nodes.forEach((_, i) => this.picked.add(this.key(si, i)))); c.renderOverlay(); return true; }
    if (!picked.length) return false;
    this.ensurePath(c);
    const nb = (si, i) => { const sub = this.subs[si]; const n = sub.nodes.length; return [sub.nodes[sub.closed ? (i - 1 + n) % n : i - 1], sub.nodes[sub.closed ? (i + 1) % n : i + 1]]; };
    let label = id;
    if (id === 'corner' || id === 'smooth' || id === 'symmetric') {
      for (const [si, i] of picked) {
        const node = this.subs[si].nodes[i];
        const [prev, next] = nb(si, i);
        if (id === 'corner') node.kind = 'corner'; else setNodeKind(node, id, prev, next);
      }
    } else if (id === 'auto') {
      for (const [si, i] of picked) {
        const node = this.subs[si].nodes[i];
        const [prev, next] = nb(si, i);
        node.hin = null; node.hout = null;
        setNodeKind(node, 'smooth', prev, next);
      }
    } else if (id === 'line' || id === 'curve') {
      // Segments between two picked nodes next to each other.
      const set = new Set(this.picked);
      this.subs.forEach((sub, si) => {
        const n = sub.nodes.length;
        for (let i = 0; i < (sub.closed ? n : n - 1); i += 1) {
          const j = (i + 1) % n;
          if (!set.has(this.key(si, i)) || !set.has(this.key(si, j))) continue;
          const a = sub.nodes[i]; const b = sub.nodes[j];
          if (id === 'line') { a.hout = null; b.hin = null; a.kind = 'corner'; b.kind = 'corner'; } else if (!a.hout && !b.hin) {
            a.hout = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 };
            b.hin = { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 };
          }
        }
      });
    } else if (id === 'add') {
      const set = new Set(this.picked);
      const fresh = [];
      for (let si = 0; si < this.subs.length; si += 1) {
        const sub = this.subs[si];
        for (let i = (sub.closed ? sub.nodes.length : sub.nodes.length - 1) - 1; i >= 0; i -= 1) {
          const j = (i + 1) % sub.nodes.length;
          if (set.has(this.key(si, i)) && set.has(this.key(si, j))) fresh.push([si, insertNode(this.subs, si, i, 0.5)]);
        }
      }
      if (!fresh.length) return false;
      this.picked = new Set();
    } else if (id === 'delete') {
      this.subs = deleteNodes(this.subs, picked.map(([sub, index]) => ({ sub, index })));
      this.picked = new Set();
      if (!this.subs.length) { const el = this.el; c.select([]); el.remove(); this.el = null; c.changed('deleteNodes'); return true; }
      label = 'deleteNodes';
    } else if (id === 'break') {
      // Split the path at each picked node (a closed subpath opens there).
      const [si, i] = picked[0];
      const sub = this.subs[si];
      if (sub.closed) {
        const nodes = [...sub.nodes.slice(i), ...sub.nodes.slice(0, i)];
        const end = { ...nodes[0], hin: nodes[0].hin, hout: null };
        nodes[0] = { ...nodes[0], hin: null };
        this.subs[si] = { closed: false, nodes: [...nodes, end] };
      } else if (i > 0 && i < sub.nodes.length - 1) {
        const a = sub.nodes.slice(0, i + 1).map((n) => ({ ...n }));
        const b = sub.nodes.slice(i).map((n) => ({ ...n }));
        a[a.length - 1].hout = null;
        b[0].hin = null;
        this.subs.splice(si, 1, { closed: false, nodes: a }, { closed: false, nodes: b });
      } else return false;
      this.picked = new Set();
    } else if (id === 'join') {
      // Two end nodes: of one subpath → closes it; of two → joins them into one.
      const ends = picked.filter(([si, i]) => !this.subs[si].closed && (i === 0 || i === this.subs[si].nodes.length - 1));
      if (ends.length !== 2) return false;
      const [[s1, i1], [s2, i2]] = ends;
      if (s1 === s2) { this.subs[s1].closed = true; } else {
        let a = this.subs[s1].nodes; let b = this.subs[s2].nodes;
        const rev = (list) => list.map((n) => ({ ...n, hin: n.hout, hout: n.hin })).reverse();
        if (i1 === 0) a = rev(a);
        if (i2 !== 0) b = rev(b);
        const joined = [...a, ...b];
        const lo = Math.min(s1, s2); const hi = Math.max(s1, s2);
        this.subs.splice(hi, 1);
        this.subs.splice(lo, 1, { closed: false, nodes: joined });
      }
      this.picked = new Set();
    } else if (id === 'close') {
      for (const [si] of picked) this.subs[si].closed = !this.subs[si].closed;
    } else return false;
    this.write(c);
    c.changed(label);
    return true;
  },
  keyDown(c, e) {
    if (!this.el) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') return this.command(c, 'delete');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') return this.command(c, 'selectAll');
    if (e.key === 'Escape' && this.picked.size) { this.picked = new Set(); c.renderOverlay(); return true; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && this.picked.size) {
      this.ensurePath(c);
      const step = (e.shiftKey ? 10 : 1) * c.hooks.nudge();
      const [ax, ay] = arrows[e.key];
      const inv = invert(docMatrix(this.el, c.svg));
      const v = { x: inv.a * ax * step + inv.c * ay * step, y: inv.b * ax * step + inv.d * ay * step };
      for (const k of this.picked) {
        const [si, i] = k.split(':').map(Number);
        const node = this.subs[si]?.nodes[i];
        if (!node) continue;
        node.x += v.x; node.y += v.y;
        if (node.hin) node.hin = { x: node.hin.x + v.x, y: node.hin.y + v.y };
        if (node.hout) node.hout = { x: node.hout.x + v.x, y: node.hout.y + v.y };
      }
      this.write(c);
      c.changed('moveNodes');
      return true;
    }
    return false;
  },
  overlay(c) {
    if (this.el && !this.el.isConnected) this.load(c);
    if (!this.el || this.el !== this.target(c)) this.load(c);
    const parts = [];
    const st = this.state;
    if (this.el) {
      const m = c.elementToView(this.el);
      parts.push(`<path class="ov-node-path" d="${serialize(transformSegments(fromNodes(this.subs), m), 1)}"/>`);
      for (const [si, i, side] of this.visibleHandles()) {
        const node = this.subs[si]?.nodes[i];
        if (!node?.[side]) continue;
        const a = apply(m, node);
        const b = apply(m, node[side]);
        parts.push(`<line class="ov-handle-line" x1="${n2(a.x)}" y1="${n2(a.y)}" x2="${n2(b.x)}" y2="${n2(b.y)}"/><circle class="ov-node-handle" cx="${n2(b.x)}" cy="${n2(b.y)}" r="3.5"/>`);
      }
      this.subs.forEach((sub, si) => sub.nodes.forEach((node, i) => {
        const q = apply(m, node);
        const on = this.picked.has(this.key(si, i));
        const kind = nodeKind(node) === 'corner' ? 'corner' : 'smooth';
        parts.push(kind === 'corner'
          ? `<rect class="ov-node ${on ? 'on' : ''} ${i === 0 ? 'first' : ''}" x="${n2(q.x - 4)}" y="${n2(q.y - 4)}" width="8" height="8" transform="rotate(45 ${n2(q.x)} ${n2(q.y)})"/>`
          : `<circle class="ov-node ${on ? 'on' : ''} ${i === 0 ? 'first' : ''}" cx="${n2(q.x)}" cy="${n2(q.y)}" r="4.5"/>`);
      }));
    }
    if (st?.kind === 'band') {
      const r = rectFromPoints(c.toView(st.start), c.toView(st.now));
      parts.push(`<rect class="ov-band" x="${n2(r.x)}" y="${n2(r.y)}" width="${n2(r.width)}" height="${n2(r.height)}"/>`);
    }
    return parts.join('');
  },
  /** For the status bar and the tool bar: how many nodes are picked, of how many. */
  info() { return { picked: this.picked?.size ?? 0, total: (this.subs ?? []).reduce((s, sub) => s + sub.nodes.length, 0), el: this.el }; },
};

// ───────────────────────── shapes drawn by dragging

/** In the space of the container new elements go into. */
const toContainer = (c, p) => apply(invert(c.hooks.containerMatrix()), p);

function shapeTool(id, cursor, make, update) {
  return {
    id,
    cursor,
    down(c, e, p) {
      const start = c.snapPoint(c.fromView(p));
      this.state = { start, el: null };
    },
    drag(c, e, p) {
      const st = this.state;
      if (!st) return;
      let now = c.snapPoint(c.fromView(p));
      if (!st.el) {
        if (dist(c.toView(st.start), c.toView(now)) < 3) return;
        st.el = make(c, this.options(c));
      }
      update(c, st.el, st.start, now, e, this.options(c));
      c.renderOverlay();
    },
    up(c, e, p) {
      const st = this.state;
      this.state = null;
      if (!st) return;
      if (!st.el) {
        // A click: select what is there (as the selector would).
        const hit = c.hitTest(p);
        c.select(hit ? [hit] : []);
        return;
      }
      c.select([st.el]);
      c.changed(`draw:${id}`);
    },
    options(c) { return c.hooks.toolOptions(id); },
    cancel(c) { if (this.state?.el) this.state.el.remove(); this.state = null; c.renderOverlay(); },
    overlay(c) { return this.state?.el ? `<text class="ov-label" x="${n2(c.toView(this.state.start).x + 8)}" y="${n2(c.toView(this.state.start).y - 8)}">${this.label?.(c) ?? ''}</text>` : ''; },
  };
}

/** The box of a drag: Shift / Ctrl square, Alt from the centre. */
function dragBox(start, now, e) {
  let dx = now.x - start.x;
  let dy = now.y - start.y;
  if (e.shiftKey || e.ctrlKey) { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * s; dy = Math.sign(dy || 1) * s; }
  if (e.altKey) return { x: start.x - Math.abs(dx), y: start.y - Math.abs(dy), width: Math.abs(dx) * 2, height: Math.abs(dy) * 2 };
  return rectFromPoints(start, { x: start.x + dx, y: start.y + dy });
}

export const rectTool = shapeTool('rect', 'crosshair',
  (c, o) => c.hooks.newElement('rect', { x: 0, y: 0, width: 0, height: 0, ...(o.rx ? { rx: o.rx, ry: o.ry || o.rx } : {}) }, 'shape'),
  (c, el, start, now, e) => {
    const b = dragBox(start, now, e);
    const p = toContainer(c, { x: b.x, y: b.y });
    const q = toContainer(c, { x: b.x + b.width, y: b.y + b.height });
    const r = rectFromPoints(p, q);
    for (const k of ['x', 'y', 'width', 'height']) el.setAttribute(k, fmt(r[k], 3));
  });

export const ellipseTool = shapeTool('ellipse', 'crosshair',
  (c) => c.hooks.newElement('ellipse', { cx: 0, cy: 0, rx: 0, ry: 0 }, 'shape'),
  (c, el, start, now, e) => {
    const b = dragBox(start, now, e);
    const p = toContainer(c, { x: b.x, y: b.y });
    const q = toContainer(c, { x: b.x + b.width, y: b.y + b.height });
    const r = rectFromPoints(p, q);
    el.setAttribute('cx', fmt(r.x + r.width / 2)); el.setAttribute('cy', fmt(r.y + r.height / 2));
    el.setAttribute('rx', fmt(r.width / 2)); el.setAttribute('ry', fmt(r.height / 2));
  });

export const lineTool = shapeTool('line', 'crosshair',
  (c) => c.hooks.newElement('line', { x1: 0, y1: 0, x2: 0, y2: 0 }, 'line'),
  (c, el, start, now, e) => {
    const end = e.shiftKey || e.ctrlKey ? snapAngle(start, now, 15) : now;
    const a = toContainer(c, start);
    const b = toContainer(c, end);
    el.setAttribute('x1', fmt(a.x)); el.setAttribute('y1', fmt(a.y)); el.setAttribute('x2', fmt(b.x)); el.setAttribute('y2', fmt(b.y));
  });

/** Regular polygons and stars: drag from the centre; the pointer sets the size and the turn (Ctrl: 15° steps). */
export function starGeometry(o) {
  const pts = starPoints(o.cx, o.cy, o.corners, o.r1, o.r1 * o.ratio, o.rotation, o.star);
  return o.rounding ? { tag: 'path', d: serialize(roundedPolygon(pts, o.rounding), 3) } : { tag: 'polygon', points: pointsString(pts) };
}

export function applyStar(c, el, o) {
  const g = starGeometry(o);
  let target = el;
  if (g.tag !== el.localName) {
    target = document.createElementNS(SVGNS, g.tag);
    for (const attr of el.attributes) if (!['points', 'd'].includes(attr.name)) target.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    el.replaceWith(target);
  }
  if (g.tag === 'path') target.setAttribute('d', g.d); else target.setAttribute('points', g.points);
  target.dataset.msvStar = JSON.stringify(o);
  return target;
}

export const starTool = {
  ...shapeTool('star', 'crosshair', () => null, () => {}),
  drag(c, e, p) {
    const st = this.state;
    if (!st) return;
    const now = c.snapPoint(c.fromView(p));
    if (!st.el) {
      if (dist(c.toView(st.start), c.toView(now)) < 3) return;
      st.el = c.hooks.newElement('polygon', { points: '' }, 'shape');
    }
    const o = this.options(c);
    const center = toContainer(c, st.start);
    const tip = toContainer(c, now);
    let rotation = angleOf(center, tip);
    if (e.ctrlKey || e.shiftKey) rotation = Math.round(rotation / 15) * 15;
    const geo = { cx: center.x, cy: center.y, r1: dist(center, tip), corners: o.corners, ratio: o.ratio, star: o.star, rounding: o.rounding / 100, rotation };
    st.el = applyStar(c, st.el, geo);
    c.renderOverlay();
  },
};

export const spiralTool = {
  ...shapeTool('spiral', 'crosshair', () => null, () => {}),
  drag(c, e, p) {
    const st = this.state;
    if (!st) return;
    const now = c.fromView(p);
    if (!st.el) {
      if (dist(c.toView(st.start), c.toView(now)) < 3) return;
      st.el = c.hooks.newElement('path', { d: '' }, 'line');
    }
    const o = this.options(c);
    const center = toContainer(c, st.start);
    const tip = toContainer(c, now);
    let rotation = angleOf(center, tip) - o.turns * 360;
    if (e.ctrlKey) rotation = Math.round(rotation / 15) * 15;
    const r = dist(center, tip);
    st.el.setAttribute('d', serialize(spiralPath(center.x, center.y, r * (o.inner / 100), r, o.turns, rotation, o.divergence), 3));
    c.renderOverlay();
  },
};

// ───────────────────────── pen (Bézier curves)

export const penTool = {
  id: 'pen',
  cursor: 'crosshair',
  activate() { this.nodes = []; this.state = null; },
  cancel(c) { this.nodes = []; this.state = null; c.renderOverlay(); },
  down(c, e, p) {
    let at = c.snapPoint(c.fromView(p));
    const last = this.nodes[this.nodes.length - 1];
    if (last && (e.shiftKey || e.ctrlKey)) at = snapAngle(last, at, 15);
    // Back on the first node: close the path.
    if (this.nodes.length > 1 && near(c.toView(this.nodes[0]), p, 7)) { this.finish(c, true); return; }
    this.nodes.push({ x: at.x, y: at.y, hin: null, hout: null });
    this.state = { dragging: true, node: this.nodes[this.nodes.length - 1] };
    c.renderOverlay();
  },
  drag(c, e, p) {
    const st = this.state;
    if (!st || this.options(c).mode === 'polyline') return;
    const at = c.fromView(p);
    const node = st.node;
    if (dist(c.toView(node), p) < 3) { node.hin = null; node.hout = null; return; }
    node.hout = { x: at.x, y: at.y };
    node.hin = e.altKey ? node.hin : { x: 2 * node.x - at.x, y: 2 * node.y - at.y };
    c.renderOverlay();
  },
  up() { this.state = null; },
  move(c, e, p) { this.pointer = c.fromView(p); if (this.nodes.length) c.renderOverlay(); },
  dblclick(c) {
    // The double click added a node on top of the last one.
    if (this.nodes.length > 1) { const a = this.nodes[this.nodes.length - 1]; const b = this.nodes[this.nodes.length - 2]; if (dist(a, b) * c.scale < 4) { b.hout = a.hout; this.nodes.pop(); } }
    this.finish(c, false);
  },
  options(c) { return c.hooks.toolOptions('pen'); },
  keyDown(c, e) {
    if (!this.nodes.length) return false;
    if (e.key === 'Enter') { this.finish(c, false); return true; }
    if (e.key === 'Escape') { this.cancel(c); return true; }
    if (e.key === 'Backspace' || e.key === 'Delete') { this.nodes.pop(); c.renderOverlay(); return true; }
    return false;
  },
  finish(c, closed) {
    const nodes = this.nodes;
    this.nodes = [];
    this.state = null;
    if (nodes.length < 2) { c.renderOverlay(); return; }
    const inv = invert(c.hooks.containerMatrix());
    const local = nodes.map((n) => ({ x: apply(inv, n).x, y: apply(inv, n).y, hin: n.hin && apply(inv, n.hin), hout: n.hout && apply(inv, n.hout) }));
    const el = c.hooks.newElement('path', { d: nodesToPath([{ closed, nodes: local }], 3) }, closed ? 'shape' : 'line');
    c.select([el]);
    c.changed('draw:pen');
  },
  overlay(c) {
    if (!this.nodes.length) return '';
    const view = this.nodes.map((n) => ({ x: c.toView(n).x, y: c.toView(n).y, hin: n.hin && c.toView(n.hin), hout: n.hout && c.toView(n.hout) }));
    const parts = [`<path class="ov-draft" d="${serialize(fromNodes([{ closed: false, nodes: view }]), 1)}"/>`];
    const last = view[view.length - 1];
    if (this.pointer && !this.state) {
      const q = c.toView(this.pointer);
      parts.push(last.hout ? `<path class="ov-rubber" d="M${n2(last.x)} ${n2(last.y)}C${n2(last.hout.x)} ${n2(last.hout.y)} ${n2(q.x)} ${n2(q.y)} ${n2(q.x)} ${n2(q.y)}"/>` : `<line class="ov-rubber" x1="${n2(last.x)}" y1="${n2(last.y)}" x2="${n2(q.x)}" y2="${n2(q.y)}"/>`);
    }
    for (const n of view) {
      for (const h of [n.hin, n.hout]) if (h) parts.push(`<line class="ov-handle-line" x1="${n2(n.x)}" y1="${n2(n.y)}" x2="${n2(h.x)}" y2="${n2(h.y)}"/><circle class="ov-node-handle" cx="${n2(h.x)}" cy="${n2(h.y)}" r="3"/>`);
      parts.push(`<rect class="ov-node" x="${n2(n.x - 3.5)}" y="${n2(n.y - 3.5)}" width="7" height="7"/>`);
    }
    return parts.join('');
  },
};

// ───────────────────────── pencil and brush (freehand)

export const pencilTool = {
  id: 'pencil',
  cursor: 'crosshair',
  down(c, e, p) { this.points = [c.fromView(p)]; },
  drag(c, e, p) {
    if (!this.points) return;
    const q = c.fromView(p);
    if (dist(this.points[this.points.length - 1], q) * c.scale > 1.5) { this.points.push(q); c.renderOverlay(); }
  },
  up(c) {
    const pts = this.points;
    this.points = null;
    if (!pts || pts.length < 2) { c.renderOverlay(); return; }
    const o = c.hooks.toolOptions('pencil');
    const inv = invert(c.hooks.containerMatrix());
    const local = pts.map((q) => apply(inv, q));
    const closed = o.autoClose && dist(c.toView(pts[0]), c.toView(pts[pts.length - 1])) < 10 && pts.length > 4;
    const el = c.hooks.newElement('path', { d: serialize(freehandPath(local, o.smoothing, closed), 3) }, closed ? 'shape' : 'line');
    c.select([el]);
    c.changed('draw:pencil');
  },
  cancel(c) { this.points = null; c.renderOverlay(); },
  overlay(c) {
    if (!this.points) return '';
    return `<polyline class="ov-draft" points="${this.points.map((q) => { const v = c.toView(q); return `${n2(v.x)},${n2(v.y)}`; }).join(' ')}"/>`;
  },
};

/** A calligraphic brush: a filled outline whose width follows the nib angle and the speed. */
export const brushTool = {
  id: 'brush',
  cursor: 'crosshair',
  down(c, e, p) { this.points = [{ ...c.fromView(p), t: performance.now() }]; },
  drag(c, e, p) {
    if (!this.points) return;
    const q = c.fromView(p);
    if (dist(this.points[this.points.length - 1], q) * c.scale > 1.5) { this.points.push({ ...q, t: performance.now() }); c.renderOverlay(); }
  },
  outline(c, pts) {
    const o = c.hooks.toolOptions('brush');
    const width = o.width / c.scale;
    const nib = (o.angle * Math.PI) / 180;
    const left = []; const right = [];
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[Math.max(0, i - 1)]; const b = pts[Math.min(pts.length - 1, i + 1)];
      const speed = Math.min(1, dist(a, b) * c.scale / 40);
      const dir = Math.atan2(b.y - a.y, b.x - a.x);
      // Wide across the nib, thin along it (fixed nib), thinner when fast (thinning).
      const fixed = o.fixation / 100;
      const across = Math.abs(Math.sin(dir - nib));
      const w = (width / 2) * (fixed * across + (1 - fixed)) * (1 - (o.thinning / 100) * speed) + width * 0.04;
      const normal = fixed ? nib + Math.PI / 2 : dir + Math.PI / 2;
      const taper = Math.min(1, (i + 1) / 4, (pts.length - i) / 4);
      left.push({ x: pts[i].x + Math.cos(normal) * w * taper, y: pts[i].y + Math.sin(normal) * w * taper });
      right.push({ x: pts[i].x - Math.cos(normal) * w * taper, y: pts[i].y - Math.sin(normal) * w * taper });
    }
    return [...left, ...right.reverse()];
  },
  up(c) {
    const pts = this.points;
    this.points = null;
    if (!pts || pts.length < 2) { c.renderOverlay(); return; }
    const inv = invert(c.hooks.containerMatrix());
    const ring = this.outline(c, pts).map((q) => apply(inv, q));
    const el = c.hooks.newElement('path', { d: serialize(smoothThrough(ring, true), 3) }, 'brush');
    c.select([el]);
    c.changed('draw:brush');
  },
  cancel(c) { this.points = null; c.renderOverlay(); },
  overlay(c) {
    if (!this.points || this.points.length < 2) return '';
    return `<polygon class="ov-brush" points="${this.outline(c, this.points).map((q) => { const v = c.toView(q); return `${n2(v.x)},${n2(v.y)}`; }).join(' ')}"/>`;
  },
};

// ───────────────────────── text

export const textTool = {
  id: 'text',
  cursor: 'text',
  hoverTargets: true,
  down(c, e, p) {
    const hit = c.hitTest(p, { deep: true });
    let text = hit;
    while (text && text.localName !== 'text' && text !== c.svg) text = text.parentElement;
    if (text?.localName === 'text') { c.hooks.editText(text, false); return; }
    const at = toContainer(c, c.snapPoint(c.fromView(p)));
    const el = c.hooks.newElement('text', { x: fmt(at.x), y: fmt(at.y) }, 'text');
    c.hooks.editText(el, true);
  },
};

// ───────────────────────── zoom, hand, measure

export const zoomTool = {
  id: 'zoom',
  cursor: 'zoom-in',
  down(c, e, p) { this.state = { start: p, now: p, out: e.altKey || e.shiftKey }; },
  drag(c, e, p) { if (this.state) { this.state.now = p; c.renderOverlay(); } },
  up(c) {
    const st = this.state;
    this.state = null;
    if (!st) return;
    const r = rectFromPoints(st.start, st.now);
    if (r.width > 6 && r.height > 6) { const a = c.fromView({ x: r.x, y: r.y }); const b = c.fromView({ x: r.x + r.width, y: r.y + r.height }); c.fitRect(rectFromPoints(a, b), 0); return; }
    c.zoomBy(st.out ? 0.5 : 2, st.start);
  },
  overlay() {
    const st = this.state;
    if (!st) return '';
    const r = rectFromPoints(st.start, st.now);
    return `<rect class="ov-band" x="${n2(r.x)}" y="${n2(r.y)}" width="${n2(r.width)}" height="${n2(r.height)}"/>`;
  },
};

export const handTool = {
  id: 'hand',
  cursor: 'grab',
  down(c, e) { c.dragging = false; c.startPan(e); },
};

export const measureTool = {
  id: 'measure',
  cursor: 'crosshair',
  down(c, e, p) { const a = c.snapPoint(c.fromView(p)); this.state = { a, b: a }; },
  drag(c, e, p) {
    if (!this.state) return;
    let b = c.snapPoint(c.fromView(p));
    if (e.shiftKey || e.ctrlKey) b = snapAngle(this.state.a, b, 15);
    this.state.b = b;
    c.renderOverlay();
    const len = dist(this.state.a, b);
    c.hooks.onMeasure?.({ length: len, angle: -angleOf(this.state.a, b), dx: b.x - this.state.a.x, dy: b.y - this.state.a.y });
  },
  up() { /* the measurement stays shown until the next one */ },
  cancel(c) { this.state = null; c.renderOverlay(); },
  overlay(c) {
    if (!this.state) return '';
    const a = c.toView(this.state.a);
    const b = c.toView(this.state.b);
    const len = dist(this.state.a, this.state.b);
    const ang = -angleOf(this.state.a, this.state.b);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return `<line class="ov-measure" x1="${n2(a.x)}" y1="${n2(a.y)}" x2="${n2(b.x)}" y2="${n2(b.y)}"/><circle class="ov-measure-end" cx="${n2(a.x)}" cy="${n2(a.y)}" r="3"/><circle class="ov-measure-end" cx="${n2(b.x)}" cy="${n2(b.y)}" r="3"/>
      <text class="ov-label" x="${n2(mid.x + 10)}" y="${n2(mid.y - 10)}">${fmt(len, 2)} · ${fmt(ang, 1)}°</text>
      <text class="ov-label small" x="${n2(mid.x + 10)}" y="${n2(mid.y + 6)}">Δx ${fmt(this.state.b.x - this.state.a.x, 2)} · Δy ${fmt(this.state.b.y - this.state.a.y, 2)}</text>`;
  },
};

// ───────────────────────── eyedropper

export const dropperTool = {
  id: 'dropper',
  cursor: 'copy',
  hoverTargets: true,
  down(c, e, p) {
    const hit = c.hitTest(p, { deep: true });
    if (!hit) return;
    const fill = computedStyle(hit, 'fill');
    const stroke = computedStyle(hit, 'stroke');
    const paint = { fill: ownStyle(hit, 'fill') || fill, stroke: ownStyle(hit, 'stroke') || stroke, 'stroke-width': ownStyle(hit, 'stroke-width') || computedStyle(hit, 'stroke-width') };
    c.hooks.pickedStyle(paint, { strokeOnly: e.shiftKey, fillOnly: e.altKey });
  },
};

// ───────────────────────── gradient handles

export const gradientTool = {
  id: 'gradient',
  cursor: 'crosshair',
  hoverTargets: true,
  /** The gradient of the first selected element, with its handles in that element's user space. */
  info(c) {
    const el = c.selection[0];
    if (!el?.isConnected) return null;
    const prop = this.prop ?? 'fill';
    const paint = paintOf(el, prop, c.svg);
    if (paint.type !== 'linear' && paint.type !== 'radial') return { el, prop, gradient: null };
    return { el, prop, gradient: paint.el, kind: paint.type };
  },
  /** userSpaceOnUse with coordinates in the element's user space (objectBoundingBox numbers are converted). */
  absolute(c, el, g) {
    if (g.getAttribute('gradientUnits') === 'userSpaceOnUse') return;
    let b;
    try { b = el.getBBox(); } catch { return; }
    const conv = (name, d, axis) => { const raw = String(g.getAttribute(name) ?? d); const v = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw); return axis === 'x' ? b.x + v * b.width : b.y + v * b.height; };
    if (g.localName === 'linearGradient') {
      const vals = { x1: conv('x1', 0, 'x'), y1: conv('y1', 0, 'y'), x2: conv('x2', 1, 'x'), y2: conv('y2', 0, 'y') };
      for (const [k, v] of Object.entries(vals)) g.setAttribute(k, fmt(v, 3));
    } else {
      const cx = conv('cx', 0.5, 'x'); const cy = conv('cy', 0.5, 'y');
      const rRaw = String(g.getAttribute('r') ?? '0.5');
      const r = (rRaw.endsWith('%') ? parseFloat(rRaw) / 100 : parseFloat(rRaw)) * Math.max(b.width, b.height);
      g.setAttribute('cx', fmt(cx)); g.setAttribute('cy', fmt(cy)); g.setAttribute('r', fmt(r));
      if (g.hasAttribute('fx')) g.setAttribute('fx', fmt(conv('fx', 0.5, 'x'))); if (g.hasAttribute('fy')) g.setAttribute('fy', fmt(conv('fy', 0.5, 'y')));
    }
    g.setAttribute('gradientUnits', 'userSpaceOnUse');
    g.removeAttribute('gradientTransform');
  },
  points(c, info) {
    const g = info.gradient;
    let b = { x: 0, y: 0, width: 1, height: 1 };
    const bbox = g.getAttribute('gradientUnits') !== 'userSpaceOnUse';
    if (bbox) { try { b = info.el.getBBox(); } catch { /* none */ } }
    const v = (name, d, axis) => { const raw = String(g.getAttribute(name) ?? d); const n = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw); return bbox ? (axis === 'x' ? b.x + n * b.width : b.y + n * b.height) : n; };
    const gt = g.getAttribute('gradientTransform') ? localMatrixOf(g.getAttribute('gradientTransform')) : null;
    const m = c.elementToView(info.el);
    const map = (pt) => apply(m, gt ? apply(gt, pt) : pt);
    if (g.localName === 'linearGradient') return { a: map({ x: v('x1', 0, 'x'), y: v('y1', 0, 'y') }), b: map({ x: v('x2', 1, 'x'), y: v('y2', 0, 'y') }) };
    const cx = v('cx', 0.5, 'x'); const cy = v('cy', 0.5, 'y');
    const rr = parseFloat(g.getAttribute('r') ?? '0.5') * (bbox ? Math.max(b.width, b.height) : 1);
    return { a: map({ x: cx, y: cy }), b: map({ x: cx + rr, y: cy }) };
  },
  down(c, e, p) {
    const info = this.info(c);
    if (info?.gradient) {
      const pts = this.points(c, info);
      if (near(pts.a, p)) { this.state = { kind: 'a', info }; return; }
      if (near(pts.b, p)) { this.state = { kind: 'b', info }; return; }
    }
    const hit = c.hitTest(p);
    if (hit && !c.selection.includes(hit)) { c.select([hit]); return; }
    if (!hit && !info) return;
    // A drag over the selected object makes a new linear gradient along it.
    this.state = { kind: 'new', start: c.fromView(p), info: this.info(c) };
  },
  drag(c, e, p) {
    const st = this.state;
    if (!st?.info) return;
    const el = st.info.el;
    const inv = invert(docMatrix(el, c.svg));
    let docP = c.snapPoint(c.fromView(p));
    if (st.kind === 'new') {
      if (dist(c.toView(st.start), p) < 4) return;
      if (!st.made) {
        const paint = paintOf(el, st.info.prop, c.svg);
        const base = paint.type === 'color' ? paint.color : '#3b82f6';
        const g = makeGradient(c.svg, 'linear', [{ offset: 0, color: base, opacity: 1 }, { offset: 1, color: base, opacity: 0 }]);
        setStyle(el, st.info.prop, `url(#${g.id})`);
        g.setAttribute('gradientUnits', 'userSpaceOnUse');
        st.made = g;
      }
      if (e.ctrlKey) docP = snapAngle(st.start, docP, 15);
      const a = apply(inv, st.start); const b = apply(inv, docP);
      st.made.setAttribute('x1', fmt(a.x)); st.made.setAttribute('y1', fmt(a.y)); st.made.setAttribute('x2', fmt(b.x)); st.made.setAttribute('y2', fmt(b.y));
      st.changed = true;
      c.renderOverlay();
      return;
    }
    const g = st.changed ? st.info.gradient : ownGradient(el, st.info.prop, c.svg);
    st.info.gradient = g;
    this.absolute(c, el, g);
    const q = apply(inv, docP);
    if (g.localName === 'linearGradient') {
      g.setAttribute(st.kind === 'a' ? 'x1' : 'x2', fmt(q.x)); g.setAttribute(st.kind === 'a' ? 'y1' : 'y2', fmt(q.y));
    } else if (st.kind === 'a') { g.setAttribute('cx', fmt(q.x)); g.setAttribute('cy', fmt(q.y)); g.removeAttribute('fx'); g.removeAttribute('fy'); } else {
      const cx = parseFloat(g.getAttribute('cx')); const cy = parseFloat(g.getAttribute('cy'));
      g.setAttribute('r', fmt(Math.hypot(q.x - cx, q.y - cy)));
    }
    st.changed = true;
    c.renderOverlay();
  },
  up(c) {
    const st = this.state;
    this.state = null;
    if (st?.changed) c.changed('gradient');
  },
  overlay(c) {
    const info = this.info(c);
    if (!info?.gradient) return '';
    const { a, b } = this.points(c, info);
    return `<line class="ov-gradient" x1="${n2(a.x)}" y1="${n2(a.y)}" x2="${n2(b.x)}" y2="${n2(b.y)}"/><rect class="ov-gradient-end" x="${n2(a.x - 5)}" y="${n2(a.y - 5)}" width="10" height="10"/><circle class="ov-gradient-end" cx="${n2(b.x)}" cy="${n2(b.y)}" r="5.5"/>`;
  },
};

function localMatrixOf(text) {
  const el = document.createElementNS(SVGNS, 'g');
  el.setAttribute('transform', text);
  return localMatrix(el);
}

// ───────────────────────── spray and eraser

export const sprayTool = {
  id: 'spray',
  cursor: 'crosshair',
  down(c, e, p) {
    if (!c.selection.length) { c.hooks.notify?.('info', 'spraySelect'); return; }
    this.state = { sources: [...c.selection], made: [], p, last: 0 };
    this.spray(c);
  },
  drag(c, e, p) { if (this.state) { this.state.p = p; this.spray(c); } },
  spray(c) {
    const st = this.state;
    const now = performance.now();
    if (now - st.last < 35) return;
    st.last = now;
    const o = c.hooks.toolOptions('spray');
    for (let k = 0; k < o.amount; k += 1) {
      const src = st.sources[Math.floor(Math.random() * st.sources.length)];
      if (!src.isConnected) continue;
      const [copy] = duplicate([src], c.svg);
      const b = docBounds(src, c.svg);
      if (!b) continue;
      const r = (Math.sqrt(Math.random()) * o.radius) / c.scale;
      const a = Math.random() * Math.PI * 2;
      const target = c.fromView({ x: st.p.x + Math.cos(a) * r * c.scale, y: st.p.y + Math.sin(a) * r * c.scale });
      const center = rectCenter(b);
      const s = 1 + (Math.random() * 2 - 1) * (o.scaleJitter / 100);
      const rot = (Math.random() * 2 - 1) * o.rotateJitter;
      const T = compose(translate(target.x - center.x, target.y - center.y), rotate(rot, center.x, center.y), scaleAt(s, s, center.x, center.y));
      transformElements([copy], T, c.svg, c.hooks.transformOptions());
      st.made.push(copy);
    }
    c.renderOverlay();
  },
  up(c) {
    const st = this.state;
    this.state = null;
    if (st?.made.length) { c.select(st.made); c.changed('spray'); }
  },
  overlay(c) {
    const p = this.state?.p;
    if (!p) return '';
    return `<circle class="ov-brush-ring" cx="${n2(p.x)}" cy="${n2(p.y)}" r="${c.hooks.toolOptions('spray').radius}"/>`;
  },
};

export const eraserTool = {
  id: 'eraser',
  cursor: 'crosshair',
  down(c, e, p) { this.state = { hits: new Set(), trail: [p] }; this.erase(c, p); },
  drag(c, e, p) { if (this.state) { this.state.trail.push(p); this.erase(c, p); } },
  erase(c, p) {
    const hit = c.hitTest(p);
    if (hit && !this.state.hits.has(hit)) { this.state.hits.add(hit); hit.style.opacity = '0.25'; }
    c.renderOverlay();
  },
  up(c) {
    const st = this.state;
    this.state = null;
    if (!st?.hits.size) { c.renderOverlay(); return; }
    for (const el of st.hits) el.remove();
    c.select([]);
    c.changed('erase');
  },
  cancel(c) { if (this.state) for (const el of this.state.hits) el.style.removeProperty('opacity'); this.state = null; c.renderOverlay(); },
  overlay() {
    const t = this.state?.trail;
    if (!t?.length) return '';
    return `<polyline class="ov-eraser" points="${t.map((q) => `${n2(q.x)},${n2(q.y)}`).join(' ')}"/>`;
  },
};

/**
 * The knife: drag a line across shapes to cut them into pieces along it (Shift: a straight cut from
 * where the drag began). It cuts the selected shapes, or — with nothing selected — every visible,
 * unlocked shape the line crosses. The Rust core does the cutting (app hook `knife`).
 */
export const knifeTool = {
  id: 'knife',
  cursor: 'crosshair',
  down(c, e, p) { this.points = [c.fromView(p)]; this.straight = Boolean(e.shiftKey); c.renderOverlay(); },
  drag(c, e, p) {
    if (!this.points) return;
    const q = c.fromView(p);
    if (e.shiftKey) {
      this.straight = true;
      this.points = [this.points[0], q];
    } else if (this.straight) {
      // Shift let go: the straight part stays, the line goes on freehand.
      this.straight = false;
      this.points.push(q);
    } else if (dist(this.points[this.points.length - 1], q) * c.scale > 1.5) this.points.push(q);
    c.renderOverlay();
  },
  async up(c) {
    const pts = this.points;
    this.points = null;
    c.renderOverlay();
    if (!pts || pts.length < 2) return;
    const pieces = await c.hooks.knife(pts);
    if (pieces?.length) {
      c.select(pieces);
      c.changed('knife');
    }
  },
  cancel(c) { this.points = null; c.renderOverlay(); },
  overlay(c) {
    if (!this.points) return '';
    const pts = this.points.map((q) => { const v = c.toView(q); return `${n2(v.x)},${n2(v.y)}`; }).join(' ');
    return `<polyline class="ov-knife-halo" points="${pts}"/><polyline class="ov-knife" points="${pts}"/>`;
  },
};

// ───────────────────────── ready-made shapes, arcs, tables

/** The drag's box in the container's coordinates. */
function containerBox(c, start, now, e) {
  const b = dragBox(start, now, e);
  const p = toContainer(c, { x: b.x, y: b.y });
  const q = toContainer(c, { x: b.x + b.width, y: b.y + b.height });
  return rectFromPoints(p, q);
}

/** Triangles, arrows, a heart, a cloud, a speech bubble … (editor/shapes.js), drawn by a drag. */
export const shapeKindTool = shapeTool('shape', 'crosshair',
  (c, o) => c.hooks.newElement('path', { d: '', 'data-msv-shape': o.kind }, 'shape'),
  (c, el, start, now, e, o) => {
    const r = containerBox(c, start, now, e);
    el.setAttribute('d', shapePath(o.kind, r.x, r.y, r.width, r.height));
  });

/** Pie slices, arcs and chords of an ellipse drawn by a drag; the angles are the tool's options. */
export const arcTool = shapeTool('arc', 'crosshair',
  (c, o) => c.hooks.newElement('path', { d: '' }, o.kind === 'arc' ? 'line' : 'shape'),
  (c, el, start, now, e, o) => {
    const r = containerBox(c, start, now, e);
    el.setAttribute('d', arcPath(r.x, r.y, r.width, r.height, o.start, o.end, o.kind));
  });

/** A table: a frame and rows × columns of lines, in one group. */
export const tableTool = shapeTool('table', 'crosshair',
  (c, o) => {
    const g = c.hooks.newElement('g', { 'data-msv-table': `${o.rows}x${o.cols}` }, 'shape');
    g.append(document.createElementNS(SVGNS, 'rect'), document.createElementNS(SVGNS, 'path'));
    g.lastChild.setAttribute('fill', 'none');
    return g;
  },
  (c, el, start, now, e, o) => {
    const r = containerBox(c, start, now, e);
    const parts = tableParts(r.x, r.y, r.width, r.height, o.rows, o.cols);
    for (const [k, v] of Object.entries(parts.frame)) el.firstChild.setAttribute(k, v);
    el.lastChild.setAttribute('d', parts.lines || 'M0 0');
  });

// ───────────────────────── connector: an arrow that joins two objects and follows them

export const connectorTool = {
  id: 'connector',
  cursor: 'crosshair',
  hoverTargets: true,
  /** The object under the pointer that a connector can join (not a connector, not `skip`). */
  target(c, p, skip = []) {
    return c.hitTest(p, { deep: c.deepPick(false), all: true }).find((el) => !skip.includes(el) && !el.dataset?.msvConnector) ?? null;
  },
  down(c, e, p) {
    const from = this.target(c, p);
    this.state = { from, start: c.snapPoint(c.fromView(p)), el: null, to: null };
  },
  drag(c, e, p) {
    const st = this.state;
    if (!st) return;
    const now = c.snapPoint(c.fromView(p));
    if (!st.el) {
      if (dist(c.toView(st.start), c.toView(now)) < 4) return;
      const o = c.hooks.toolOptions('connector');
      st.el = c.hooks.newElement('path', { d: '', 'data-msv-connector': o.style }, 'line');
      if (o.arrow) setMarker(st.el, 'end', 'arrow', c.svg);
    }
    st.to = this.target(c, p, [st.el, st.from].filter(Boolean));
    const boxA = st.from ? docBounds(st.from, c.svg) : null;
    const boxB = st.to ? docBounds(st.to, c.svg) : null;
    const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const endB = boxB ? centre(boxB) : now;
    const a = boxA ? edgePoint(boxA, endB) : st.start;
    const b = boxB ? edgePoint(boxB, boxA ? centre(boxA) : st.start) : now;
    const back = invert(docMatrix(st.el, c.svg));
    st.el.setAttribute('d', connectorPath(apply(back, a), apply(back, b), st.el.dataset.msvConnector));
    c.renderOverlay();
  },
  up(c, e, p) {
    const st = this.state;
    this.state = null;
    if (!st) return;
    if (!st.el) { const hit = c.hitTest(p); c.select(hit ? [hit] : []); return; }
    for (const [key, el] of [['msvFrom', st.from], ['msvTo', st.to]]) {
      if (!el) continue;
      if (!el.id) el.id = uniqueId(c.svg, el.localName);
      st.el.dataset[key] = el.id;
    }
    routeConnector(st.el, c.svg);
    c.select([st.el]);
    c.changed('draw:connector');
  },
  cancel(c) { this.state?.el?.remove(); this.state = null; c.renderOverlay(); },
  overlay(c) {
    const st = this.state;
    const box = st?.to ? docBounds(st.to, c.svg) : null;
    if (!box) return '';
    const p = c.toView({ x: box.x, y: box.y });
    const q = c.toView({ x: box.x + box.width, y: box.y + box.height });
    return `<rect class="ov-hover" x="${n2(Math.min(p.x, q.x))}" y="${n2(Math.min(p.y, q.y))}" width="${n2(Math.abs(q.x - p.x))}" height="${n2(Math.abs(q.y - p.y))}"/>`;
  },
};

// ───────────────────────── paint bucket

/** A click fills an object with the current fill colour (Shift: its stroke with the stroke colour). */
export const bucketTool = {
  id: 'bucket',
  cursor: 'copy',
  hoverTargets: true,
  down(c, e, p) {
    const hit = c.hitTest(p, { deep: c.deepPick(e.ctrlKey || e.metaKey) });
    if (hit) c.hooks.paintBucket(hit, { stroke: e.shiftKey });
  },
};

export const TOOLS = [selectTool, nodeTool, rectTool, ellipseTool, starTool, spiralTool, lineTool, shapeKindTool, arcTool, tableTool, connectorTool, penTool, pencilTool, brushTool, textTool, gradientTool, dropperTool, bucketTool, sprayTool, eraserTool, knifeTool, measureTool, zoomTool, handTool];
export const toolById = (id) => TOOLS.find((t) => t.id === id) ?? selectTool;

export { textLines, setTextLines, boundsOf, unionRect, distToSegment, multiply, polyPath, byId, refId };
