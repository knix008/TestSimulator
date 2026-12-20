// Picking nodes: one, all, in a box, a circle or a loop, along the links, like the active one, and by name.
import { bool, choice, given, int, num } from './opprops.js';
import { insideLoop } from './gestures.js';
import { NODE_TYPES } from './nodes.js';
import { activeNode, nodeName, pick, pickedNodes, setActive, sizeOf, wayOf } from './treespace.js';

/** The node at a place: the one on top; frames count by their head and edges only where nothing else is. */
export function nodeAt(ctx, graph, { x, y }) {
  const holds = (n, pad = 0) => { const { w, h } = sizeOf(ctx, n); return x >= n.x - pad && x <= n.x + w + pad && y >= n.y - pad && y <= n.y + h + pad; };
  return graph.nodes.findLast((n) => n.type !== 'FRAME' && holds(n, n.type === 'REROUTE' ? 4 : 0)) ?? graph.nodes.findLast((n) => n.type === 'FRAME' && holds(n)) ?? null;
}
/** Nodes in the order their results are needed, from what feeds to what is fed; loose ones last. */
export function inOrder(graph) {
  const done = new Set(); const out = []; const linked = new Set(graph.links.flatMap((l) => [l.from, l.to])); const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const visit = (n, deep = 0) => { if (!n || done.has(n.id) || deep > 5000) return; done.add(n.id); for (const l of graph.links) if (l.to === n.id) visit(byId.get(l.from), deep + 1); out.push(n); };
  for (const n of graph.nodes) if (linked.has(n.id)) visit(n);
  return [...out, ...graph.nodes.filter((n) => !linked.has(n.id))];
}
const colourKey = (n) => (n.useColor ? (n.color ?? []).map((x) => x.toFixed(4)).join() : '');
const CUT = /[._\- ]/;
/** What a name starts or ends with, up to a full stop, dash, line or space; null when there is none. */
const part = (name, end) => { const at = end ? Math.max(...['.', '-', '_', ' '].map((c) => name.lastIndexOf(c))) : name.search(CUT); return at < 0 ? null : end ? name.slice(at) : name.slice(0, at + 1); };
const ALIKE = {
  TYPE: (a) => (n) => n.type === a.type && (n.type !== 'GROUP' || n.group?.id === a.group?.id),
  COLOR: (a) => (n) => colourKey(n) === colourKey(a),
  PREFIX: (a) => { const own = part(nodeName(a), false); return (n) => own !== null && part(nodeName(n), false) === own; },
  SUFFIX: (a) => { const own = part(nodeName(a), true); return (n) => own !== null && part(nodeName(n), true) === own; },
};

export const MODE = choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB']);
const box = ['xmin', 'xmax', 'ymin', 'ymax'].map((n) => given(n, null, 'number'));
const WAIT = given('wait_for_input', true);

export function registerSelectOps({ op, tool }) {
  const quiet = { undo: false };
  op('select', 'Select', '선택', 'tool-select', [bool('extend', 'Extend', '추가'), bool('deselect', 'Deselect', '선택에서 빼기'), bool('toggle', 'Toggle Selection', '선택 뒤집기'), bool('deselect_all', 'Deselect On Nothing', '빈 곳이면 모두 해제'), given('select_passthrough', false), given('location', null, 'vec2'), given('node'), given('socket_select', false), given('clear_viewer', false)], (s, p, ctx) => {
    const [x, y] = p.location ?? []; const at = p.location ? { x, y } : ctx.nodeSpace?.pointer?.();
    const node = p.node ? s.graph.nodes.find((n) => n.id === p.node) : at && nodeAt(ctx, s.graph, at);
    if (!node) {
      let done = p.deselect_all && pick(ctx.doc, s.graph, []);
      if (p.clear_viewer && s.kind === 'GEOMETRY') for (const n of s.graph.nodes) if (n.type === 'VIEWER' && n.values.active) { n.values.active = false; done = true; }
      return done;
    }
    const on = pickedNodes(ctx.doc, s.graph).includes(node);
    if (p.select_passthrough && on && !p.extend && !p.deselect && !p.toggle) return false;
    if (p.deselect || (p.toggle && on && activeNode(ctx.doc, s.graph) === node)) return pick(ctx.doc, s.graph, [node], 'SUB');
    const changed = pick(ctx.doc, s.graph, [node], p.extend || p.toggle ? 'ADD' : 'SET'); const was = activeNode(ctx.doc, s.graph); setActive(ctx.doc, node); return changed || was !== node;
  }, quiet);
  op('select_all', '(De)select All', '모두 선택·해제', 'select-all', [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], (s, p, { doc }) => {
    const on = pickedNodes(doc, s.graph); const act = p.action === 'TOGGLE' ? (on.length ? 'DESELECT' : 'SELECT') : p.action;
    return pick(doc, s.graph, act === 'SELECT' ? s.graph.nodes : act === 'DESELECT' ? [] : s.graph.nodes.filter((n) => !on.includes(n)));
  }, { ...quiet, key: 'A' });
  op('select_box', 'Box Select', '사각형 선택', 'tool-box', [bool('tweak', 'Tweak', '빈 곳에서만'), ...box, WAIT, MODE], (s, p, ctx) => {
    if (p.xmin === null) return tool(ctx, 'box', p);
    const [l, r, o, u] = [Math.min(p.xmin, p.xmax), Math.max(p.xmin, p.xmax), Math.min(p.ymin, p.ymax), Math.max(p.ymin, p.ymax)];
    // A frame is picked only when all of it is in the box, or every box in a frame would take the frame too.
    return pick(ctx.doc, s.graph, s.graph.nodes.filter((n) => { const { w, h } = sizeOf(ctx, n); return n.type === 'FRAME' ? n.x >= l && n.x + w <= r && n.y >= o && n.y + h <= u : n.x < r && n.x + w > l && n.y < u && n.y + h > o; }), p.mode);
  }, { ...quiet, key: 'B' });
  op('select_circle', 'Circle Select', '원 선택', 'tool-circle', [given('x', null, 'number'), given('y', null, 'number'), int('radius', 'Radius', '반지름', 25, 1, 10000), WAIT, MODE], (s, p, ctx) => {
    if (p.x === null) return tool(ctx, 'circle', p);
    return pick(ctx.doc, s.graph, s.graph.nodes.filter((n) => { const { w, h } = sizeOf(ctx, n); const [dx, dy] = [Math.max(n.x - p.x, 0, p.x - n.x - w), Math.max(n.y - p.y, 0, p.y - n.y - h)]; return n.type === 'FRAME' ? [[n.x, n.y], [n.x + w, n.y], [n.x, n.y + h], [n.x + w, n.y + h]].every(([x, y]) => Math.hypot(x - p.x, y - p.y) <= p.radius) : Math.hypot(dx, dy) <= p.radius; }), p.mode);
  }, { ...quiet, key: 'C' });
  op('select_lasso', 'Lasso Select', '올가미 선택', 'tool-lasso', [bool('tweak', 'Tweak', '빈 곳에서만'), given('path', null, 'path'), bool('use_smooth_stroke', 'Stabilize Stroke', '선 안정화'), num('smooth_stroke_factor', 'Smooth Stroke Factor', '안정화 정도', 0.75, 0.5, 0.99), int('smooth_stroke_radius', 'Smooth Stroke Radius', '안정화 반지름', 35, 10, 200), MODE], (s, p, ctx) => {
    if (!p.path) return tool(ctx, 'lasso', p);
    const loop = wayOf(p.path).map((q) => [q.x, q.y]); if (loop.length < 3) return false;
    return pick(ctx.doc, s.graph, s.graph.nodes.filter((n) => { const { w, h } = sizeOf(ctx, n); return n.type === 'FRAME' ? [[n.x, n.y], [n.x + w, n.y], [n.x, n.y + h], [n.x + w, n.y + h]].every(([x, y]) => insideLoop(loop, x, y)) : insideLoop(loop, n.x + w / 2, n.y + h / 2); }), p.mode);
  }, quiet);
  const along = (id, en, ko, from, to, key) => op(id, en, ko, 'link', [], (s, p, { doc }) => { const on = new Set(pickedNodes(doc, s.graph).map((n) => n.id)); return pick(doc, s.graph, s.graph.nodes.filter((n) => s.graph.links.some((l) => on.has(l[from]) && l[to] === n.id)), 'ADD'); }, { ...quiet, key, picked: true });
  along('select_linked_to', 'Select Linked To', '이어진 다음 노드 선택', 'from', 'to', 'Shift+L');
  along('select_linked_from', 'Select Linked From', '이어진 앞 노드 선택', 'to', 'from', 'L');
  op('select_grouped', 'Select Grouped', '비슷한 노드 선택', 'group', [bool('extend', 'Extend', '추가'), choice('type', 'Type', '기준', 'TYPE', ['TYPE', 'COLOR', 'PREFIX', 'SUFFIX'])], (s, p, { doc }) => {
    const node = activeNode(doc, s.graph); if (!node) return false; const like = ALIKE[p.type](node); const found = s.graph.nodes.filter(like); return found.length > 0 && pick(doc, s.graph, found, p.extend ? 'ADD' : 'SET');
  }, { ...quiet, key: 'Shift+G' });
  op('select_same_type_step', 'Activate Same Type Next/Prev', '같은 종류의 다음·이전 노드', 'next', [bool('prev', 'Previous', '이전')], (s, p, ctx) => {
    const node = activeNode(ctx.doc, s.graph); if (!node) return false; const list = inOrder(s.graph).filter((n) => n.type === node.type); const next = list[list.indexOf(node) + (p.prev ? -1 : 1)]; if (!next) return false;
    pick(ctx.doc, s.graph, [next]); setActive(ctx.doc, next); ctx.nodeSpace?.reveal?.(next); return true;
  }, { ...quiet, key: 'Shift+]' });
  op('find_node', 'Find Node', '노드 찾기', 'search', [given('name')], (s, p, ctx) => {
    if (!p.name) return tool(ctx, 'find', p);
    const found = findNodes(s.graph, p.name)[0]; if (!found) return false;
    const changed = pick(ctx.doc, s.graph, [found]); const was = activeNode(ctx.doc, s.graph); setActive(ctx.doc, found); ctx.nodeSpace?.reveal?.(found); return changed || was !== found || Boolean(ctx.nodeSpace?.reveal);
  }, { ...quiet, key: 'Ctrl+F' });
}
/** Nodes whose name, label, kind or group has the words: the closest first. */
export function findNodes(graph, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean); const score = (n) => { const spec = NODE_TYPES[n.type]; const all = [nodeName(n), n.label, n.name, spec?.en, spec?.ko, n.group?.name, n.id].filter(Boolean).map((x) => x.toLowerCase()); if (!words.every((w) => all.some((x) => x.includes(w)))) return 0; return all.some((x) => x === text.toLowerCase()) ? 3 : all.some((x) => x.startsWith(words[0] ?? '')) ? 2 : 1; };
  return graph.nodes.map((n) => [n, score(n)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}
