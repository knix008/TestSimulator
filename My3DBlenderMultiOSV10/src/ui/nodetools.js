// The Node Editor's tools that follow the pointer: moving, picking in shapes, cutting, muting and rerouting links, wiring, resizing, finding.
// `ed` is the editor: { app, root, svg, state, space(), localPos, toWorld, pointer, box(node), curve, socketAt, moved(nodes), drawLinks, act, settle, rebuild }.
import { attach, carried, insertOn, link, makeRoom, removeNodes, waysThrough } from '../core/treeedit.js';
import { findNodes } from '../core/treeselect.js';
import { activeNode, linkPoints, pickedNodes } from '../core/treespace.js';
import { NODE_TYPES, nodeSockets } from '../core/nodes.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const GRID = 20;

export function createNodeTools(ed) {
  const { app, root, svg, state } = ed;
  const win = () => root.ownerDocument.defaultView;
  let running = null;
  const draft = (cls = 'node-trace') => { const line = document.createElementNS(NS, 'path'); line.setAttribute('class', cls); return line; };
  /** Takes all pointer and key events until the tool ends. `on`: { move, down, up, key, wheel, end }. */
  function hold(cursor, on) {
    stop();
    const w = win();
    const eat = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    // Nodes and wires carried to the edge take the view along.
    const pan = on.edge && ed.edgePan ? ed.edgePan((e) => { ed.point(e); on.move?.(e); }) : null;
    const move = (e) => { ed.point(e); pan?.move(e); on.move?.(e); };
    const down = (e) => { eat(e); ed.point(e); on.down?.(e); };
    const up = (e) => { ed.point(e); on.up?.(e); };
    const key = (e) => { if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) { on.mod?.(e); return; } eat(e); on.key?.(e); };
    const wheel = on.wheel ? (e) => { eat(e); on.wheel(e); } : null;
    const menu = (e) => eat(e);
    w.addEventListener('pointermove', move, true);
    w.addEventListener('pointerdown', down, true);
    w.addEventListener('pointerup', up, true);
    w.addEventListener('keydown', key, true);
    w.addEventListener('contextmenu', menu, true);
    if (wheel) w.addEventListener('wheel', wheel, { capture: true, passive: false });
    root.style.cursor = cursor;
    const me = { end(how) {
      if (running !== me) return;
      running = null;
      pan?.stop();
      w.removeEventListener('pointermove', move, true);
      w.removeEventListener('pointerdown', down, true);
      w.removeEventListener('pointerup', up, true);
      w.removeEventListener('keydown', key, true);
      if (wheel) w.removeEventListener('wheel', wheel, { capture: true });
      // The menu a right press asks for comes after the press that ended the tool.
      w.setTimeout(() => w.removeEventListener('contextmenu', menu, true), 80);
      root.style.cursor = '';
      on.end?.(how);
    } };
    running = me;
    return me;
  }
  const stop = () => running?.end(false);

  // ─────────────── moving
  /** Moves nodes with the pointer. `drag`: the press it began with, ends when it is let go. */
  function grab({ nodes = null, attach: into = true, insert = true, removeOnCancel = false, copied = false, done = false, drag = null } = {}) {
    const s = ed.space();
    const list = nodes ?? (s ? pickedNodes(app.doc, s.graph) : []);
    if (!s || !list.length) return false;
    const from = new Map(carried(s.graph, list).map((n) => [n, [n.x, n.y]]));
    const start = ed.pointer() ?? { x: list[0].x, y: list[0].y };
    const lead = list.includes(activeNode(app.doc, s.graph)) ? activeNode(app.doc, s.graph) : list[0];
    let axis = null;
    let typed = '';
    let left = app.settings.nodeInsertLeft === true;
    let way = [0, 0];
    let hit = null;
    const place = (e) => {
      const p = ed.pointer() ?? start;
      let [dx, dy] = [p.x - start.x, p.y - start.y];
      if (Boolean(app.settings.nodeSnap) !== Boolean(e?.ctrlKey)) { const [x, y] = from.get(lead); [dx, dy] = [Math.round((x + dx) / GRID) * GRID - x, Math.round((y + dy) / GRID) * GRID - y]; }
      if (typed && !Number.isNaN(Number(typed))) [dx, dy] = axis === 'y' ? [0, -Number(typed)] : [Number(typed), 0];
      else if (axis) [dx, dy] = axis === 'x' ? [dx, 0] : [0, dy];
      way = [dx, dy];
      for (const [n, [x, y]] of from) { n.x = x + dx; n.y = y + dy; }
      hit = insert && list.length === 1 && !e?.altKey ? linkUnder(s.graph, list[0]) : null;
      ed.moved([...from.keys()], hit);
    };
    const tool = hold('move', {
      edge: true, move: place, mod: place,
      down: (e) => tool.end(e.button === 0),
      up: () => { if (drag) tool.end(true); },
      key: (e) => {
        const key = e.key.toLowerCase();
        if (key === 'escape') tool.end(false);
        else if (key === 'enter' || key === ' ') tool.end(true);
        else if (key === 'x' || key === 'y') { axis = axis === key ? null : key; place(e); } else if (key === 't') { left = !left; app.settings.nodeInsertLeft = left; app.saveSettings?.(); say(); } else if (/^[\d.-]$/.test(key)) { typed = key === '-' ? (typed.startsWith('-') ? typed.slice(1) : `-${typed}`) : typed + key; place(e); } else if (key === 'backspace') { typed = typed.slice(0, -1); place(e); }
      },
      end: (ok) => {
        app.status('');
        ed.moved([], null);
        if (!ok) {
          for (const [n, [x, y]] of from) { n.x = x; n.y = y; }
          if (removeOnCancel) removeNodes(s.graph, list);
          if (removeOnCancel || copied || done) { ed.settle(); app.commitSelection(); }
          ed.rebuild();
          return;
        }
        if (hit && insertOn(s.graph, list[0], hit) && app.settings.nodeAutoOffset !== false) makeRoom(app.ctx, s.graph, list[0], { margin: app.settings.nodeOffsetMargin ?? 80, left });
        if (into) attach(app.ctx, s.graph, list);
        const still = !way[0] && !way[1] && !hit;
        if (!still) ed.settle();
        if (copied || done) app.commitSelection(); else if (!still) app.commit('Move Nodes');
        ed.rebuild();
      },
    });
    const say = () => app.status(t(`Move: click to place · X/Y one direction · Ctrl grid · T pushes to the ${left ? 'left' : 'right'} · Esc cancels`, `이동: 눌러서 놓기 · X/Y 한 방향 · Ctrl 격자 · T 밀어내는 방향(${left ? '왼쪽' : '오른쪽'}) · Esc 취소`));
    if (!drag) say();
    place(drag);
    return true;
  }
  /** The link a node lies on that could lead through it. */
  function linkUnder(graph, node) {
    if (node.type === 'FRAME' || graph.links.some((l) => l.from === node.id || l.to === node.id)) return null;
    const { w, h: high } = ed.box(node);
    const mid = [node.x + w / 2, node.y + high / 2];
    let best = null;
    for (const l of graph.links) {
      let near = Infinity;
      for (const p of linkPoints(app.ctx, graph, l)) if (p.x >= node.x && p.x <= node.x + w && p.y >= node.y && p.y <= node.y + high) near = Math.min(near, Math.hypot(p.x - mid[0], p.y - mid[1]));
      if (near < (best?.near ?? Infinity) && waysThrough(graph, node, l)) best = { near, l };
    }
    return best?.l ?? null;
  }

  // ─────────────── shapes drawn with the pointer
  /** Follows a drag; `done(way, e)` gets its places in the tree. `drag`: the press, when there was one already. */
  function trace(shape, done, drag = null, cls = 'node-trace') {
    const line = draft(cls);
    let way = null;
    let button = 0;
    const begin = (e) => { button = e.button; way = [ed.pointer()]; };
    const tool = hold('crosshair', {
      down: (e) => { if (way) return; if (e.button === 2) { tool.end(null); return; } begin(e); },
      move: () => { if (!way) return; way.push(ed.pointer()); line.setAttribute('d', shape(way)); if (!line.parentNode) svg.append(line); },
      up: (e) => { if (way && e.button === button) tool.end(e); },
      key: (e) => { if (e.key === 'Escape') tool.end(null); },
      end: (e) => { line.remove(); if (e && way?.length > 1) done(way, e); },
    });
    if (drag) begin(drag);
    return true;
  }
  const boxShape = (w) => { const [a, b] = [w[0], w.at(-1)]; return `M${a.x},${a.y}H${b.x}V${b.y}H${a.x}Z`; };
  const along = (w) => `M${w.map((p) => `${p.x},${p.y}`).join('L')}`;
  const modeOf = (e, mode) => (e.shiftKey ? 'ADD' : e.ctrlKey ? 'SUB' : mode ?? 'SET');
  const box = ({ mode, drag } = {}) => trace(boxShape, (w, e) => { const [a, b] = [w[0], w.at(-1)]; ed.act('node.select_box', { xmin: a.x, xmax: b.x, ymin: a.y, ymax: b.y, mode: modeOf(e, mode) }); }, drag);
  const lasso = ({ mode, drag, use_smooth_stroke: smooth, smooth_stroke_factor: factor = 0.75 } = {}) => trace((w) => `${along(w)}Z`, (w, e) => {
    const way = smooth ? w.reduce((out, p) => { const q = out.at(-1) ?? p; out.push({ x: p.x + (q.x - p.x) * factor, y: p.y + (q.y - p.y) * factor }); return out; }, []) : w;
    ed.act('node.select_lasso', { path: way.map((p) => [p.x, p.y]), mode: e.ctrlKey && e.altKey ? (e.shiftKey ? 'SUB' : mode ?? 'SET') : modeOf(e, mode) });
  }, drag);
  const onLinks = (id) => ({ drag } = {}) => trace(along, (w) => ed.act(id, { path: w.map((p) => [p.x, p.y]) }), drag, `node-trace ${id === 'node.add_reroute' ? '' : id === 'node.links_cut' ? 'cutting' : 'muting'}`);
  function circle({ radius = 25 } = {}) {
    let r = radius;
    let press = null;
    const ring = draft();
    const draw = () => { const p = ed.pointer(); if (!p) return; const q = r / state.zoom; ring.setAttribute('d', `M${p.x - q},${p.y}a${q},${q} 0 1 0 ${q * 2},0a${q},${q} 0 1 0 ${-q * 2},0Z`); if (!ring.parentNode) svg.append(ring); };
    const paint = () => { const p = ed.pointer(); if (p) ed.act('node.select_circle', { x: p.x, y: p.y, radius: Math.max(1, Math.round(r / state.zoom)), mode: press }); };
    const tool = hold('crosshair', {
      move: () => { draw(); if (press) paint(); },
      down: (e) => { if (e.button === 2) { tool.end(); return; } press = e.button === 1 || e.shiftKey ? 'SUB' : 'ADD'; paint(); },
      up: () => { press = null; },
      wheel: (e) => { r = Math.max(4, Math.min(400, r * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); draw(); },
      key: (e) => { if (['Escape', 'Enter', ' '].includes(e.key)) tool.end(); else if (e.key === '+' || e.key === '=') { r *= 1.12; draw(); } else if (e.key === '-') { r /= 1.12; draw(); } },
      end: () => { ring.remove(); app.status(''); },
    });
    app.status(t('Circle select: drag to pick, Shift to take out, wheel for the size, Esc to end', '원 선택: 끌어서 선택, Shift 로 빼기, 휠로 크기, Esc 로 끝내기'));
    draw();
    return true;
  }

  // ─────────────── a node's size
  function resize({ node: id, drag = null, side = 1 } = {}) {
    const s = ed.space();
    const node = s?.graph.nodes.find((n) => n.id === id);
    if (!node) return false;
    const start = ed.pointer();
    const { w, h: high } = ed.box(node);
    const was = { x: node.x, width: node.width, values: node.type === 'FRAME' ? { ...node.values } : null };
    const tool = hold(node.type === 'FRAME' ? 'nwse-resize' : 'ew-resize', {
      move: () => {
        const p = ed.pointer();
        const dx = (p.x - start.x) * side;
        if (was.values) { node.values.width = Math.max(120, w + dx); node.values.height = Math.max(60, high + p.y - start.y); } else { node.width = Math.round(Math.max(100, Math.min(1000, w + dx))); if (side < 0) node.x = was.x + w - node.width; }
        ed.moved([node], null, true);
      },
      down: (e) => tool.end(e.button === 0), up: () => { if (drag) tool.end(true); },
      key: (e) => { if (e.key === 'Escape') tool.end(false); else if (e.key === 'Enter') tool.end(true); },
      end: (ok) => {
        if (!ok) { node.x = was.x; if (was.values) node.values = was.values; else if (was.width === undefined) delete node.width; else node.width = was.width; ed.rebuild(); return; }
        ed.settle();
        app.commit('Resize Node');
        ed.rebuild();
      },
    });
    return true;
  }

  // ─────────────── wiring
  /** Draws a wire from a socket. From a wired input its wire is picked up; with Ctrl all wires of an output move to another one. */
  function wire({ node, name, dir, drag = null }) {
    const s = ed.space();
    const { graph } = s;
    const before = [...graph.links];
    let ends = null; // { from: [node id, output] } going to an input, or { to: [[node id, input]…] } going to an output
    if (dir === 'in') {
      const held = graph.links.filter((l) => l.to === node.id && l.in === name);
      if (held.length && !drag?.ctrlKey) { const [l] = held; ends = { from: [l.from, l.out] }; graph.links = graph.links.filter((x) => x !== l); } else ends = { to: [[node.id, name]] };
    } else if (drag?.ctrlKey && graph.links.some((l) => l.from === node.id && l.out === name)) { ends = { to: graph.links.filter((l) => l.from === node.id && l.out === name).map((l) => [l.to, l.in]) }; graph.links = graph.links.filter((l) => l.from !== node.id || l.out !== name); } else ends = { from: [node.id, name] };
    const loose = before.length !== graph.links.length;
    const wires = (ends.from ? [0] : ends.to).map(() => draft('node-link drawing'));
    const draw = () => {
      const p = ed.pointer();
      const goal = ed.socketAt(drag ? ed.lastEvent() : null, ends.from ? 'in' : 'out');
      const at = goal ? ed.anchor(goal.node, goal.dir, goal.name) ?? p : p;
      (ends.from ? [ends.from] : ends.to).forEach(([id, socket], i) => { const a = ed.anchor(id, ends.from ? 'out' : 'in', socket); if (a) wires[i].setAttribute('d', ends.from ? ed.curve(a, at) : ed.curve(at, a)); if (!wires[i].parentNode) svg.append(wires[i]); });
    };
    const finish = (e) => {
      const goal = ed.socketAt(e, ends.from ? 'in' : 'out');
      const of = (id) => graph.nodes.find((n) => n.id === id);
      if (goal) {
        let made = 0;
        if (ends.from) made += link(graph, of(ends.from[0]), ends.from[1], of(goal.node), goal.name); else for (const [id, socket] of ends.to) made += link(graph, of(goal.node), goal.name, of(id), socket);
        if (!made && !loose) return;
      } else if (!loose) {
        // Let go over nothing: a node to go on with is asked for.
        if (!ed.nodeUnder(e)) ed.addAlong(ends, e);
        return;
      }
      ed.settle();
      app.changed('Link Nodes', true);
    };
    const tool = hold('crosshair', {
      edge: true, move: draw,
      down: (e) => tool.end(e.button === 0 ? e : null), up: (e) => { if (drag) tool.end(e); },
      key: (e) => { if (e.key === 'Escape') tool.end(null); },
      end: (e) => { for (const w of wires) w.remove(); if (e) finish(e); else graph.links = before; ed.rebuild(); },
    });
    ed.drawLinks();
    draw();
    return true;
  }

  // ─────────────── a list to type into
  /** `rows(text)` → [{ label, note, icon, pick }]; opens at a place of the page. */
  function finder(x, y, placeholder, rows, testid) {
    const input = h('input', { type: 'text', className: 'text-field', placeholder, dataset: { testid } });
    const list = h('div', { className: 'finder-list' });
    const holder = h('div', { className: 'finder menu', dataset: { testid: `${testid}-box` } }, input, list);
    let at = 0;
    let now = [];
    const close = () => { holder.remove(); win().removeEventListener('pointerdown', outside, true); };
    const outside = (e) => { if (!holder.contains(e.target)) close(); };
    const choose = (r) => { close(); r?.pick(); };
    const draw = () => {
      now = rows(input.value.trim()).slice(0, 200);
      at = Math.max(0, Math.min(at, now.length - 1));
      list.replaceChildren(...now.map((r, i) => h('button', { type: 'button', className: `menu-item${i === at ? ' sub-open' : ''}`, dataset: { testid: r.testid }, onClick: () => choose(r) }, h('span', { className: 'menu-icon' }, r.icon ? icon(r.icon, 14) : null), h('span', { className: 'menu-label' }, r.label), r.note ? h('span', { className: 'menu-key' }, r.note) : null)));
      list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === 'Enter') choose(now[at]); else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at += e.key === 'ArrowDown' ? 1 : -1; draw(); } });
    const r = root.getBoundingClientRect();
    root.append(holder);
    draw();
    holder.style.left = `${Math.max(4, Math.min(r.width - holder.offsetWidth - 4, x - r.left))}px`;
    holder.style.top = `${Math.max(4, Math.min(r.height - holder.offsetHeight - 4, y - r.top))}px`;
    for (const type of ['pointerdown', 'contextmenu', 'wheel']) holder.addEventListener(type, (e) => e.stopPropagation());
    win().setTimeout(() => win().addEventListener('pointerdown', outside, true));
    input.focus();
    return true;
  }
  function find() {
    const r = root.getBoundingClientRect();
    return finder(r.left + r.width / 2 - 130, r.top + 30, t('Find a node…', '노드 찾기…'), (text) => {
      const { graph } = ed.space();
      const word = text.toLowerCase();
      const hits = new Set(text ? findNodes(graph, text) : graph.nodes);
      const called = (n) => { const spec = NODE_TYPES[n.type]; return `${n.label ?? ''} ${n.group?.name ?? ''} ${spec?.en ?? ''} ${spec?.ko ?? ''}`.toLowerCase().includes(word); };
      return [...hits, ...graph.nodes.filter((n) => !hits.has(n) && called(n))].map((n) => ({ label: n.label || (n.type === 'GROUP' ? n.group?.name : null) || nameOf(NODE_TYPES[n.type] ?? { en: n.type, ko: n.type }), note: n.label ? nameOf(NODE_TYPES[n.type]) : '', icon: n.type === 'FRAME' ? 'node-frame' : n.type === 'GROUP' ? 'group' : 'ed-node', testid: `find-${n.id}`, pick: () => ed.act('node.find_node', { name: n.id }) }));
    }, 'node-find');
  }

  return { hold, stop, running: () => Boolean(running), grab, box, lasso, circle, resize, wire, finder, find, cut: onLinks('node.links_cut'), mute: onLinks('node.links_mute'), reroute: onLinks('node.add_reroute'), trace, boxShape, kindsOf: nodeSockets };
}
