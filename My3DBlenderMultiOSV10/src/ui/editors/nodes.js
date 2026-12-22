// The Node Editor: shader, world, lamp, line style, geometry and compositor trees. Nodes are DOM elements in a pannable, zoomable world, links an SVG
// layer behind them. What is done to a tree are operators (core/treeops.js); tools that follow the pointer are nodetools.js, menus and keys nodemenus.js,
// the sidebar nodepanels.js, the pictures of nodes nodepreview.js and the compositor's picture behind them nodebackdrop.js.
import { chooseTreeFile } from '../../platform/treefiles.js';
import * as freestyle from '../../core/freestyle.js';
import { activeObject, getMaterial } from '../../core/doc.js';
import { NODE_TYPES, hsvToRgb, rgbToHsv } from '../../core/nodes.js';
import { rampAt } from '../../core/nodes-shade.js';
import { syncRenderLayers } from '../../core/passes.js';
import { syncImageNode } from '../../core/comp/imagelayers.js';
import { run } from '../../core/ops.js';
import { groupsFor } from '../../core/treegroups.js';
import { panelRows } from '../../core/treeface.js';
import { toolGroups } from '../../core/gn/ops.js';
import { fieldShapes } from '../../core/gn/fieldness.js';
import { NODE_WIDTH, activeNode, pick, pickedNodes, setActive, settleGroups, shownSockets, spaceOf } from '../../core/treespace.js';
import { attachNotes } from '../annotationsui.js';
import { acceptDrops } from '../assetui.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { menuTitle, openMenu } from '../menus.js';
import { nodeFields, rampField, scriptField, socketField } from '../nodefields.js';
import { button, colorField, emptyNote, numField, select, sidePanel, toggle } from '../widgets.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { createFlatView } from '../flatview.js';
import { curveWidget } from '../curvewidget.js';
import { clipNodeProps } from './clipnodes.js';
import { compositorFields } from '../compfields.js';
import { treeFields, treeSocketField, valueField } from '../treeui.js';
import { createNodeTools } from '../nodetools.js';
import { createNodeMenus, nodeKey } from '../nodemenus.js';
import { nodePanels } from '../nodepanels.js';
import { compositorPreviews, paintPreview, shaderPreview } from '../nodepreview.js';
import { createBackdrop } from '../nodebackdrop.js';
import { addonControls, addonPanelSections } from '../addonui.js';
import { SOCKET_TYPES, TREE_TYPES, activeCustomTree, customButtons, customLabel, customTrees, isCustomTree, socketColor } from '../../core/customnodes.js';

const NS = 'http://www.w3.org/2000/svg';
const SOCKET_COLOR = { VALUE: '#a1a1a1', COLOR: '#c7c729', VECTOR: '#6363c7', SHADER: '#63c763', GEOMETRY: '#00d6a3', IMAGE: '#c7a229', INT: '#598c5c', BOOLEAN: '#cca6d6', STRING: '#70b2ff', ROTATION: '#a663c7', MATRIX: '#b83385', MENU: '#666666', OBJECT: '#ed9e5c', COLLECTION: '#f5f5f5', MATERIAL: '#eb7582', TEXTURE: '#9e4fa3', BUNDLE: '#c7c7c7', CLOSURE: '#8fb3a5' };
/** This program's kinds of trees, and those add-ons made. */
const KIND_NAMES = () => [...BUILT_IN_KINDS(), ...[...TREE_TYPES.values()].map((x) => [x.id, x.label])];
const BUILT_IN_KINDS = () => [['SHADER', t('Shader', '셰이더')], ['WORLD', t('World', '월드')], ['LIGHT', t('Light', '조명')], ['LINESTYLE', t('Line Style', '선 스타일')], ['GEOMETRY', t('Geometry', '지오메트리')], ['COMPOSITOR', t('Compositor', '컴포지터')]];
const ZONE_COLORS = { REPEAT_OUTPUT: '#a05c5c', SIM_OUTPUT: '#8560a0', FOREACH_GEOMETRY_ELEMENT_OUTPUT: '#4f8a98', CLOSURE_OUTPUT: '#8f8a48' };
const VIEWED = ['GEOMETRY', 'COMPOSITOR'];
/** A socket's colour: this program's own by type, or the one its add-on gave. */
const socketCss = (type) => SOCKET_COLOR[type] ?? (socketColor(type) ? `rgb(${socketColor(type).slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(',')})` : null);
const rgb = (c) => c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) ** (1 / 2.2) * 255)).join(',');
const STEP = 8; // between the wires of an input that takes many

export function createNodeEditor(app, el, area) {
  const state = area.state ??= { tree: area.tree ?? 'SHADER', x: 40, y: 40, zoom: 1 };
  state.groupPath ??= [];
  state.nodeSideCollapsed ??= true;
  const root = h('div', { className: 'node-editor', dataset: { testid: 'node-editor' } });
  const world = h('div', { className: 'node-world' });
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'node-links');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  const nodesLayer = h('div');
  world.append(svg, nodesLayer);
  const notice = h('div', { className: 'node-notice' });
  const sideBody = h('div', { className: 'node-side', dataset: { testid: 'node-side' } });
  const side = sidePanel({ id: 'nodeSide', side: 'right', icon: 'ed-properties', title: () => t('Node', '노드'), body: sideBody, store: state, onChange: () => { sideKey = ''; app.invalidate(); } });
  const holder = h('div', { className: 'node-area' }, root, side);
  el.append(holder);

  // ─────────────── the tree
  const claim = () => { app.ctx.nodeSpace = own; };
  /** What this editor shows, without taking the operators over from another node editor. */
  const spaceFor = () => { const was = app.ctx.nodeSpace; app.ctx.nodeSpace = own; const s = spaceOf(app.ctx); app.ctx.nodeSpace = was ?? own; return s; };
  const space = () => { claim(); return spaceFor(); };
  const graphNow = () => spaceFor()?.graph ?? null;
  const kindNow = () => spaceFor()?.kind ?? state.tree;
  /** The tree being edited, or what has to be done to get one. */
  const current = () => { const s = spaceFor(); return s ? { graph: s.graph, owner: s.owner } : missing(); };
  function missing() {
    const { doc } = app;
    const obj = activeObject(doc);
    // A kind of tree an add-on made, with no tree of it yet.
    if (isCustomTree(state.tree)) return { need: 'node.new_node_tree', props: { type: state.tree }, label: t(`New ${TREE_TYPES.get(state.tree).label}`, `새 ${TREE_TYPES.get(state.tree).label}`) };
    if (!BUILT_IN_KINDS().some(([k]) => k === state.tree)) return { none: t('The add-on that made this kind of tree is off', '이 트리 종류를 만든 애드온이 꺼져 있습니다') };
    switch (state.tree) {
      case 'WORLD': return { need: 'world.use_nodes', label: t('Use World Nodes', '월드 노드 사용') };
      case 'COMPOSITOR': return { need: 'compositor.use_nodes', label: t('Use Compositor Nodes', '컴포지터 노드 사용') };
      case 'LIGHT': return obj?.type === 'LIGHT' ? { need: 'light.use_nodes', label: t('Use Light Nodes', '조명 노드 사용') } : { none: t('Select a light', '조명을 선택하세요') };
      case 'LINESTYLE': return freestyle.activeLineStyle?.(doc) ? { need: 'linestyle.use_nodes', label: t('Use Line Style Nodes', '선 스타일 노드 사용') } : { none: t('The view layer has no line set', '뷰 레이어에 선 세트가 없습니다') };
      case 'GEOMETRY': return obj?.modifiers && app.canRun('object.modifier_add') ? { need: 'object.modifier_add', props: { type: 'NODES' }, label: t('New Geometry Nodes', '새 지오메트리 노드') } : { none: t('Select a mesh object in Object Mode', '오브젝트 모드에서 메시 오브젝트를 선택하세요') };
      default: return getMaterial(doc, obj?.materials?.[obj.activeSlot ?? 0] ?? obj?.materials?.find(Boolean)) ? { need: 'material.use_nodes', label: t('Use Nodes', '노드 사용') } : { none: t('The active object has no material', '활성 오브젝트에 재질이 없습니다') };
    }
  }
  const settle = () => { const s = space(); if (s) settleGroups(s); };
  /** After a value was changed in a field; the group's other uses have it when the change is over. */
  const changed = (label, final = true) => { if (final) settle(); app.changed(label, final); };
  /** Runs an operator without a word when it had nothing to do. */
  const act = (id, props = {}) => {
    claim();
    try { const result = run(app.ctx, id, props); app.invalidate(); return result !== 'CANCELLED'; } catch (error) { app.status(error.message, true); return false; }
  };
  const op = (id, props) => { claim(); return app.op(`node.${id}`, props); };
  const can = (id) => { claim(); return app.canRun(`node.${id}`); };

  /** What is picked, as a set of node ids; it is kept in the document. */
  const ids = () => { const g = graphNow(); return g ? pickedNodes(app.doc, g).map((n) => n.id) : []; };
  const selected = {
    has: (id) => ids().includes(id), get size() { return ids().length; }, [Symbol.iterator]: () => ids()[Symbol.iterator](), forEach: (fn) => ids().forEach((id) => fn(id)),
    add(id) { const g = graphNow(); const n = g?.nodes.find((x) => x.id === id); if (n) { pick(app.doc, g, [n], 'ADD'); setActive(app.doc, n); paintSelection(); } return selected; },
    delete(id) { const g = graphNow(); const done = Boolean(g) && pick(app.doc, g, [id], 'SUB'); paintSelection(); return done; },
    clear() { const g = graphNow(); if (g) pick(app.doc, g, []); paintSelection(); },
  };

  // ─────────────── places
  let mouse = null;
  let last = null;
  let dots = new Map(); // `node|dir|socket` → its dot
  let offsets = new Map(); // the same → how far the dot is from the node's corner
  const applyView = () => { world.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.zoom})`; notes.sync(); };
  // Notes written on a tree stay with it, whichever editor shows it; those in a group with the group.
  const notesAt = () => { const s = spaceFor(); const group = s?.hosts.at(-1)?.group ?? s?.base.group; return !s ? 'node:none' : group ? `node:group:${group.id}` : `node:${s.kind}:${s.owner?.id ?? 'scene'}${s.modifier ? `:${s.owner.modifiers?.indexOf(s.modifier) ?? 0}` : ''}`; };
  const notes = attachNotes(app, { root, where: notesAt, project: ([x, y]) => [state.x + x * state.zoom, state.y - y * state.zoom], back: ([x, y]) => [(x - state.x) / state.zoom, (state.y - y) / state.zoom] });
  const toWorld = (x, y) => ({ x: (x - state.x) / state.zoom, y: (y - state.y) / state.zoom });
  const localPos = (e) => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const point = (e) => { mouse = localPos(e); last = e; };
  const pointer = () => (mouse ? toWorld(mouse.x, mouse.y) : null);
  const middle = () => toWorld(root.clientWidth / 2, root.clientHeight / 2);
  const page = (p) => { const r = root.getBoundingClientRect(); return [r.left + state.x + p.x * state.zoom, r.top + state.y + p.y * state.zoom]; };
  const atPage = () => page(pointer() ?? middle());
  acceptDrops(app, root, (e) => { claim(); const p = localPos(e); return toWorld(p.x, p.y); }, () => rebuild());
  const elOf = (id) => nodesLayer.querySelector(`[data-id="${id}"]`);
  const box = (node) => { const e = elOf(node.id); return !e?.offsetWidth ? null : node.type === 'REROUTE' ? { w: 13, h: 13 } : { w: e.offsetWidth, h: e.offsetHeight }; };
  const sizeOfNode = (node) => box(node) ?? { w: node.width ?? NODE_WIDTH, h: 100 };
  function anchor(id, dir, name) {
    const key = `${id}|${dir}|${name}`;
    let off = offsets.get(key);
    if (!off) {
      const dot = dots.get(key);
      const body = elOf(id);
      if (!dot || !body?.offsetWidth) return null;
      const [a, b] = [dot.getBoundingClientRect(), body.getBoundingClientRect()];
      if (!a.width) return null;
      const aside = body.classList.contains('reroute') ? 5 : 0;
      off = { x: (a.left + a.width / 2 - b.left) / state.zoom - aside, y: (a.top + a.height / 2 - b.top) / state.zoom - aside };
      offsets.set(key, off);
    }
    const node = graphNow()?.nodes.find((n) => n.id === id);
    return node ? { x: node.x + off.x, y: node.y + off.y } : null;
  }
  const curve = (a, b) => { const k = Math.max(30, Math.abs(b.x - a.x) * 0.5); return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`; };

  // What the operators ask of the editor they work in (see core/treespace.js).
  const own = {
    state, size: box, point: (node, dir, name) => anchor(node.id, dir, name), pointer: () => pointer() ?? (root.clientWidth ? middle() : null),
    tool: (name, p) => toolNamed(name, p), reveal: (node) => reveal(node), rename: (node) => setTimeout(() => { rebuild(); rename(node.id); }),
    /** Lets `make(true)` follow the pointer until a click or Enter; Esc undoes it. */
    follow: (cursor, make, cancel = null) => { const go = make(true); const tool = tools.hold(cursor, { move: go, down: (e) => tool.end(e.button === 0), key: (e) => { if (e.key === 'Escape') tool.end(false); else if (e.key === 'Enter') tool.end(true); }, end: (ok) => { if (!ok) cancel?.(); app.invalidate(); } }); return true; },
    entered: () => { lastKey = ''; claim(); update(); frameAll(); syncHeader(); }, view: (what) => (what === 'all' ? frameAll() : frame(pickedNodes(app.doc, graphNow() ?? { nodes: [] }))), get backdrop() { return backdrop; },
  };
  if (!app.ctx.nodeSpace?.size) claim();
  const backdrop = createBackdrop(app, root, state, { changed, rebuild: () => rebuild(), kind: kindNow });
  root.append(backdrop.el, world, notice);

  // ─────────────── links and zones
  let aimed = null; // the link a node is being put on
  function drawLinks() {
    while (svg.firstChild) svg.firstChild.remove();
    const graph = graphNow();
    if (!graph) return;
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    svg.append(...zones(graph, nodes));
    const into = new Map();
    for (const l of graph.links) { const k = `${l.to}|in|${l.in}`; if (dots.get(k)?.classList.contains('multi')) { if (into.has(k)) into.get(k).push(l); else into.set(k, [l]); } }
    for (const l of graph.links) {
      const [a, b] = [anchor(l.from, 'out', l.out), anchor(l.to, 'in', l.in)];
      if (!a || !b) continue;
      const many = into.get(`${l.to}|in|${l.in}`);
      if (many?.length > 1) b.y += (many.indexOf(l) - (many.length - 1) / 2) * STEP;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', `node-link${nodes.get(l.from)?.muted || nodes.get(l.to)?.muted ? ' muted' : ''}${l.muted ? ' off' : ''}${l === aimed ? ' aimed' : ''}`);
      path.setAttribute('d', curve(a, b));
      path.setAttribute('stroke', socketCss(dots.get(`${l.from}|out|${l.out}`)?.dataset.type) ?? '#aaa');
      svg.append(path);
    }
  }
  /** Each zone as a tinted shape round its two ends and all that lies on the way from one to the other. */
  function zones(graph, nodes) {
    const out = [];
    const reach = (from, a, b) => { const seen = new Set([from]); const go = [from]; while (go.length) { const id = go.pop(); for (const l of graph.links) if (l[a] === id && !seen.has(l[b])) { seen.add(l[b]); go.push(l[b]); } } return seen; };
    for (const start of graph.nodes) {
      const end = start.values?.paired_output && nodes.get(start.values.paired_output);
      if (!end) continue;
      const [down, up] = [reach(start.id, 'from', 'to'), reach(end.id, 'to', 'from')];
      const inside = graph.nodes.filter((n) => n === start || n === end || (down.has(n.id) && up.has(n.id)));
      const places = inside.flatMap((n) => { const { w, h: high } = sizeOfNode(n); return [[n.x - 16, n.y - 16], [n.x + w + 16, n.y - 16], [n.x - 16, n.y + high + 16], [n.x + w + 16, n.y + high + 16]]; });
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', 'node-zone');
      path.setAttribute('data-zone', start.id);
      path.style.setProperty('--zone', ZONE_COLORS[end.type] ?? '#777');
      path.setAttribute('d', `M${hull(places).map((p) => p.join(',')).join('L')}Z`);
      out.push(path);
    }
    return out;
  }

  // ─────────────── what is in a node
  /** Draws the nodes anew even while one of their fields has the keyboard: its choice may have changed which sockets there are. */
  const rebuild = () => { const on = root.ownerDocument.activeElement; if (on && holder.contains(on) && !on.closest('.finder')) on.blur(); lastKey = ''; buildNodes(); applyView(); sideKey = ''; app.invalidate(); };
  const how = { changed, reshape: rebuild };
  const line = (...kids) => h('div', { className: 'node-row' }, ...kids);

  function nodeProps(node, spec, graph, kind) {
    // A node of an add-on draws what it wants (draw_buttons); without that its settings show as they are.
    if (spec.custom) { const items = customButtons(node, graph); if (items) return addonControls(app, items, `node-${node.type}`); }
    const geometry = kind === 'GEOMETRY';
    // Things a geometry node points to have rows of their own (treeFields), and its choices may hang on each other.
    const plain = geometry && spec.gn ? { ...spec, fields: Object.fromEntries(Object.entries(spec.fields ?? {}).filter(([, f]) => f.kind !== 'object')), options: spec.optionsNow ? Object.fromEntries(Object.keys(spec.options ?? {}).map((k) => [k, spec.optionsNow(node, k)])) : spec.options } : spec;
    const out = nodeFields(app, node, plain, how);
    if (geometry) out.push(...treeFields(app, node, spec, { graph, ...how }));
    out.push(...clipNodeProps(app, node), ...compositorFields(app, graph, node, how));
    if (node.type === 'SCRIPT_OSL') out.push(...scriptField(app, node, how));
    if (node.type === 'OUTPUT_AOV') { const names = [...new Set((app.doc.viewLayers ?? []).flatMap((l) => l.aovs ?? []).map((a) => a.name))]; if (node.values.name && !names.includes(node.values.name)) names.unshift(node.values.name); out.push(line(select({ value: node.values.name ?? '', options: [['', t('(choose a pass)', '(패스 선택)')], ...names.map((x) => [x, x])], testid: 'node-OUTPUT_AOV-name', onChange: (v) => { node.values.name = v; changed('AOV'); } }))); }
    if (node.type === 'CMP_CURVES_V1') out.push(curveWidget(node, (final) => changed('Node Curve', final)));
    if (node.type === 'VALUE') out.push(line(numField({ value: node.values.value ?? 0.5, step: 0.05, testid: 'node-VALUE-value', onChange: (v, final) => { node.values.value = v; changed('Node Value', final); } })));
    if (node.type === 'RGB') out.push(line(colorField({ value: node.values.color ?? [0.5, 0.5, 0.5], onChange: (v, final) => { node.values.color = v; changed('Node Value', final); } })));
    if (node.type === 'TEX_IMAGE') out.push(line(select({ value: node.values.image, options: [[null, t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], onChange: (v) => { node.values.image = v || null; changed('Node Image'); } })));
    if (node.type === 'COLOR_RAMP') out.push(rampField(node, (f) => rampAt(node.values, f, { rgbToHsv, hsvToRgb }), how));
    if (/^CMP_CRYPTOMATTE/.test(node.type)) out.push(line(h('button', { type: 'button', className: `btn node-wide${backdrop.picking(node) ? ' primary' : ''}`, title: t('Click things in the backdrop to add them; Shift takes them out, Esc ends', '배경 그림에서 물체를 눌러 추가합니다. Shift 는 빼기, Esc 는 끝내기'), dataset: { testid: `node-${node.type}-pick` }, onClick: () => backdrop.pickMatte(node) }, icon('eyedropper', 13), h('span', null, t('Pick in the Backdrop', '배경 그림에서 고르기')))));
    return out;
  }
  const inputControl = (graph, node, socket, kind) => {
    const linked = graph.links.some((l) => l.to === node.id && l.in === socket.name && !l.muted);
    const name = h('span', { className: `sock-name${linked ? ' linked' : ''}`, title: socket.description || socket.name }, socket.name);
    node.values ??= {};
    const field = linked || socket.multi ? null : kind === 'GEOMETRY' && socket.type === 'COLOR' ? valueField(app, socket, node.values[socket.name] ?? socket.def, (v, final) => { node.values[socket.name] = v; changed('Node Value', final); }, `node-${node.type}-${socket.name}`)
      : treeSocketField(app, node, socket, changed) ?? socketField(node, SOCKET_TYPES.has(socket.type) ? { ...socket, type: SOCKET_TYPES.get(socket.type).base } : socket, changed);
    if (!field) return [name];
    if (field.classList.contains('vec-field')) return [h('div', { className: 'sock-vector' }, name, field)];
    name.classList.add('with-field');
    return [name, field];
  };
  const wiresInto = (graph, node, name) => graph.links.filter((l) => l.to === node.id && l.in === name).length;
  const socketDot = (graph, node, s, dir) => {
    const many = s.multi && dir === 'in';
    const dot = h('span', { className: `socket ${dir} sock-${s.type}${many ? ' multi' : ''}`, title: s.name, dataset: { node: node.id, socket: s.name, dir, type: s.type, testid: `socket-${node.type}-${dir}-${s.name}` } });
    if (many) dot.style.height = `${Math.max(17, 11 + (wiresInto(graph, node, s.name) - 1) * STEP)}px`;
    if (SOCKET_TYPES.has(s.type)) dot.style.background = socketCss(s.type);
    dots.set(`${node.id}|${dir}|${s.name}`, dot);
    dot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      app.setActiveArea(area);
      claim();
      point(e);
      tools.wire({ node, name: s.name, dir, drag: e });
    });
    return dot;
  };
  const socketRow = (graph, node, s, kind) => h('div', { className: 'node-row', style: s.multi ? { minHeight: `${Math.max(21, 17 + (wiresInto(graph, node, s.name) - 1) * STEP)}px` } : null }, socketDot(graph, node, s, 'in'), ...inputControl(graph, node, s, kind));
  /** The inputs of a node; a group's stand under the panels the group has. */
  const inputRows = (graph, node, inputs, kind) => {
    const face = node.type === 'GROUP' ? node.group?.graph?.interface : null;
    if (!face?.panels?.length) return inputs.map((s) => socketRow(graph, node, s, kind));
    const out = [];
    const shut = new Set(); // panels folded, or in one that is
    const isShut = (p) => node.panels?.[p.id] ?? Boolean(p.closed);
    const folded = (sockets) => h('div', { className: 'node-folded' }, sockets.map((s) => socketDot(graph, node, { ...s, multi: false }, 'in')));
    for (const { panel, depth, toggle: flag, sockets } of panelRows(face, inputs)) {
      if (panel) {
        if (shut.has(panel.parent)) { shut.add(panel.id); out.push(folded([flag, ...sockets].filter(Boolean))); continue; }
        const closed = isShut(panel);
        const flip = () => { (node.panels ??= {})[panel.id] = !closed; changed('Node Panel'); rebuild(); };
        out.push(h('div', { className: 'node-row node-part', title: panel.description || panel.name, style: { paddingLeft: `${9 + depth * 8}px` } }, flag ? socketDot(graph, node, flag, 'in') : null,
          h('button', { type: 'button', className: `node-fold panel${closed ? ' closed' : ''}`, title: closed ? t('Expand', '펼치기') : t('Collapse', '접기'), onPointerdown: (e) => e.stopPropagation(), onClick: flip, dataset: { testid: `node-panel-${panel.name}` } }, icon('down', 9)),
          flag ? toggle({ value: Boolean(node.values[flag.name] ?? flag.def), label: panel.name, testid: `node-GROUP-${flag.name}`, onChange: (v) => { node.values[flag.name] = v; changed('Node Value'); } }) : h('span', { className: 'sock-name' }, panel.name)));
        if (closed) { shut.add(panel.id); out.push(folded(sockets)); continue; }
      }
      out.push(...sockets.map((s) => socketRow(graph, node, s, kind)));
    }
    return out;
  };
  /** Which group a node runs, and the way into it. */
  const groupRow = (s, node) => {
    const all = groupsFor(s).map((g) => [g.id, g.name]);
    if (node.group && !all.some(([id]) => id === node.group.id)) all.unshift([node.group.id, node.group.name]);
    return line(select({ value: node.group?.id ?? '', options: all, testid: 'node-group-of', onChange: (id) => { const group = app.doc.nodeGroups.find((g) => g.id === id); if (group) { node.group = structuredClone(group); changed('Group'); rebuild(); } } }),
      h('button', { type: 'button', className: 'btn', title: t('Edit the group (Tab)', '그룹 안을 편집 (Tab)'), dataset: { testid: 'node-group-enter' }, onClick: () => op('group_edit', { node: node.id }) }, icon('enter', 13)));
  };

  // ─────────────── nodes
  const paintSelection = () => {
    const on = new Set(ids());
    const graph = graphNow();
    const lead = graph && activeNode(app.doc, graph)?.id;
    for (const n of nodesLayer.querySelectorAll('.node')) { n.classList.toggle('selected', on.has(n.dataset.id)); n.classList.toggle('active', on.has(n.dataset.id) && n.dataset.id === lead); }
  };
  /** Pressing `grip` picks the node and, dragged, moves what is selected, with everything inside a selected frame. */
  const movable = (node, grip) => {
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      app.setActiveArea(area);
      claim();
      point(e);
      if (backdrop.press(e)) return;
      if (e.shiftKey && (e.ctrlKey || e.altKey)) { act(e.altKey ? 'node.select' : 'node.select_link_viewer', { node: node.id }); if (e.altKey) act('node.connect_to_output'); return; }
      const on = selected.has(node.id);
      if (e.shiftKey || e.ctrlKey) act('node.select', { node: node.id, toggle: true });
      else if (!on || activeNode(app.doc, graphNow())?.id !== node.id) { if (on) { setActive(app.doc, node); app.commitSelection(); } else act('node.select', { node: node.id }); }
      paintSelection();
      if (!selected.has(node.id)) return;
      // Only a drag moves: a press alone leaves the one node picked.
      const from = localPos(e);
      const win = root.ownerDocument.defaultView;
      const off = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); };
      const move = (m) => {
        const p = localPos(m);
        if (Math.hypot(p.x - from.x, p.y - from.y) < 3) return;
        off();
        mouse = from;
        const loose = e.altKey && act('node.links_detach');
        if (loose) rebuild();
        tools.grab({ drag: e, done: loose });
      };
      const up = () => { off(); if (on && !e.shiftKey && !e.ctrlKey) { act('node.select', { node: node.id }); paintSelection(); } };
      win.addEventListener('pointermove', move);
      win.addEventListener('pointerup', up);
    });
    grip.addEventListener('dblclick', (e) => { if (e.target.closest('button, input')) return; if (node.type === 'GROUP') op('group_edit', { node: node.id }); else rename(node.id); });
  };
  const sizer = (node, cls) => h('span', { className: cls, title: t('Drag to resize', '끌어서 크기 조절'), onPointerdown: (e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); claim(); point(e); tools.resize({ node: node.id, drag: e }); } });
  const marks = (node) => [node.shortcut ? h('span', { className: 'node-key', title: t('The key that shows this viewer', '이 뷰어를 보는 키') }, String(node.shortcut)) : null, node.values?.active && /VIEWER$/.test(node.type) ? icon('eye', 11) : null, node.muted ? icon('node-mute', 11) : null];

  const buildFrame = (node) => {
    const v = node.values;
    const size = node.labelSize ?? 12;
    const head = h('div', { className: 'frame-head', style: size === 12 ? null : { fontSize: `${size}px`, height: `${size + 12}px`, lineHeight: `${size + 12}px` } }, node.label || t('Frame', '프레임'));
    const body = h('div', { className: 'node frame-node', style: { left: `${node.x}px`, top: `${node.y}px`, width: `${v.width}px`, height: `${v.height}px`, background: `rgba(${rgb(node.useColor && node.color ? node.color : v.color)},.55)` }, dataset: { id: node.id, type: 'FRAME', testid: 'node-FRAME' } }, head, sizer(node, 'frame-grip'));
    const text = app.doc.texts?.find((x) => x.id === node.text)?.body ?? v.note;
    if (text) body.append(h('div', { className: 'frame-text', style: { top: `${size + 14}px` }, dataset: { testid: 'frame-text' } }, text));
    // One that fits itself to what it holds has no size of its own; an empty one has.
    if (node.shrink && graphNow()?.nodes.some((n) => n.frame === node.id)) body.querySelector('.frame-grip')?.remove();
    movable(node, head);
    return body;
  };
  /** Frames that shrink are as large as what stands in them, the inner ones first. */
  function fitFrames(graph) {
    const done = new Set();
    const fit = (frame) => {
      if (done.has(frame)) return;
      done.add(frame);
      const held = graph.nodes.filter((n) => n.frame === frame.id);
      for (const n of held) if (n.type === 'FRAME') fit(n);
      if (!frame.shrink || !held.length) return;
      const top = (frame.labelSize ?? 12) + 22;
      const boxes = held.map((n) => { const { w, h: high } = n.type === 'FRAME' ? { w: n.values.width, h: n.values.height } : sizeOfNode(n); return [n.x, n.y, n.x + w, n.y + high]; });
      const [x, y, right, bottom] = [0, 1, 2, 3].map((k) => Math.round(Math[k < 2 ? 'min' : 'max'](...boxes.map((b) => b[k]))));
      const now = { x: x - 20, y: y - top, width: right - x + 40, height: bottom - y + top + 20 };
      if (frame.x === now.x && frame.y === now.y && frame.values.width === now.width && frame.values.height === now.height) return;
      Object.assign(frame, { x: now.x, y: now.y }); Object.assign(frame.values, { width: now.width, height: now.height });
      const e = elOf(frame.id);
      if (e) Object.assign(e.style, { left: `${now.x}px`, top: `${now.y}px`, width: `${now.width}px`, height: `${now.height}px` });
    };
    for (const n of graph.nodes) if (n.type === 'FRAME') fit(n);
  }
  const buildReroute = (graph, node) => {
    const { type } = node.values;
    const dot = h('div', { className: 'node reroute', title: node.label || nameOf(NODE_TYPES.REROUTE), style: { left: `${node.x}px`, top: `${node.y}px` }, dataset: { id: node.id, type: node.type, testid: 'node-REROUTE' } }, node.label ? h('span', { className: 'reroute-label' }, node.label) : null, socketDot(graph, node, { name: 'Input', type }, 'in'), socketDot(graph, node, { name: 'Output', type }, 'out'));
    movable(node, dot);
    return dot;
  };
  function buildNode(s, node, spec) {
    const { graph, kind } = s;
    const type = node.type === 'GROUP' && node.group ? node.group.name : nameOf(spec);
    const name = node.label || (spec.custom && customLabel(node)) || type;
    const flip = () => { if (node.collapsed) delete node.collapsed; else node.collapsed = true; changed('Collapse Node'); rebuild(); };
    const fold = h('button', { type: 'button', className: `node-fold${node.collapsed ? ' closed' : ''}`, title: node.collapsed ? t('Expand (H)', '펼치기 (H)') : t('Collapse (H)', '접기 (H)'), onPointerdown: (e) => e.stopPropagation(), onClick: flip }, icon('down', 9));
    const head = h('div', { className: `node-head head-${spec.cat.replace(/\s/g, '')}`, title: node.label ? `${name} (${type})` : name }, fold, ...marks(node), h('span', null, name));
    const tint = node.useColor && node.color ? { background: `color-mix(in srgb, rgb(${rgb(node.color)}) 70%, var(--panel))` } : {};
    const body = h('div', { className: `node${node.muted ? ' muted' : ''}${node.collapsed ? ' collapsed' : ''}`, style: { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width ?? NODE_WIDTH}px`, ...tint }, dataset: { id: node.id, type: node.type, testid: `node-${node.type}` } }, head);
    movable(node, head);
    if (node.type === 'CMP_RENDER_LAYERS') syncRenderLayers(app.doc, graph);
    if (node.type === 'CMP_IMAGE') syncImageNode(app.doc, graph, node);
    const sockets = shownSockets(node);
    if (node.collapsed) {
      // Folded, a node is its head with the sockets that are in use along its sides.
      const along = (list, dir) => { const used = list.filter((x) => graph.links.some((l) => (dir === 'in' ? l.to === node.id && l.in === x.name : l.from === node.id && l.out === x.name))); const all = used.length ? used : list.slice(0, 1); return all.map((x, i) => { const dot = socketDot(graph, node, { ...x, multi: false }, dir); dot.style.top = `${((i + 1) / (all.length + 1)) * 100}%`; return dot; }); };
      const [ins, outs] = [along(sockets.inputs, 'in'), along(sockets.outputs, 'out')];
      body.style.height = `${Math.max(23, Math.max(ins.length, outs.length) * 13)}px`;
      body.append(...ins, ...outs, sizer(node, 'node-grip'));
      return body;
    }
    if (node.preview && kind !== 'GEOMETRY') body.append(h('canvas', { className: 'node-preview', width: 8, height: 8, dataset: { preview: node.id, testid: `node-preview-${node.type}` } }));
    for (const out of sockets.outputs) body.append(h('div', { className: 'node-row out' }, h('span', { className: 'sock-name' }, out.name), socketDot(graph, node, out, 'out')));
    if (!node.hideOptions) body.append(...nodeProps(node, spec, graph, kind));
    if (node.type === 'GROUP') body.append(groupRow(s, node));
    body.append(...inputRows(graph, node, sockets.inputs, kind), sizer(node, 'node-grip'));
    // The fields of a node start in one column, after its longest name.
    const names = [...body.querySelectorAll('.sock-name.with-field')].map((x) => [...x.textContent].reduce((n, c) => n + (c > '\u1100' ? 2 : 1), 0));
    if (names.length) body.style.setProperty('--name', `${Math.max(...names)}ch`);
    return body;
  }
  /** Sockets of a geometry tree by what they carry: a circle for one value, a diamond for a field, a diamond with a dot for either. */
  function paintShapes(graph) {
    const shapes = fieldShapes(graph);
    for (const dot of dots.values()) {
      const { node, dir, socket } = dot.dataset;
      const shape = shapes.shape(node, dir, socket);
      dot.classList.toggle('field', shape !== 'one'); dot.classList.toggle('either', shape === 'either');
      dot.title = `${socket} · ${shape === 'one' ? t('one value', '값 하나') : shape === 'field' ? t('a field', '필드') : t('a value or a field', '값 또는 필드')}`;
    }
  }
  function buildNodes() {
    dots = new Map();
    offsets = new Map();
    const s = spaceFor();
    notice.style.display = s ? 'none' : 'flex';
    world.style.display = s ? '' : 'none';
    if (!s) {
      nodesLayer.replaceChildren();
      const info = missing();
      notice.replaceChildren(info.none ? emptyNote(info.none) : button(info.label, () => app.op(info.need, info.props ?? {}), { className: 'primary', icon: 'add', testid: 'node-use' }));
      return;
    }
    const { graph } = s;
    nodesLayer.replaceChildren(...graph.nodes.filter((n) => n.type === 'FRAME').map(buildFrame), ...graph.nodes.filter((n) => n.type !== 'FRAME' && NODE_TYPES[n.type]).map((n) => (n.type === 'REROUTE' ? buildReroute(graph, n) : buildNode(s, n, NODE_TYPES[n.type]))));
    if (s.kind === 'GEOMETRY') paintShapes(graph);
    if (graph.nodes.some((n) => n.shrink)) fitFrames(graph);
    drawLinks();
    paintSelection();
    queuePreviews();
  }

  // ─────────────── pictures of nodes, made one at a time when there is nothing else to do
  let turn = 0;
  function queuePreviews() {
    const s = spaceFor();
    const my = ++turn;
    const canvases = [...nodesLayer.querySelectorAll('canvas.node-preview')];
    if (!s || !canvases.length) return;
    const nodeOf = (c) => s.graph.nodes.find((n) => n.id === c.dataset.preview);
    const fail = (c, error) => { c.title = error?.message ?? String(error); };
    const settled = () => { offsets.clear(); drawLinks(); };
    if (s.kind === 'COMPOSITOR') {
      setTimeout(() => {
        if (my !== turn) return;
        try {
          const { exposure, gamma, viewTransform, viewCurves, whiteBalance } = app.doc.render;
          const made = compositorPreviews(app.doc, app.images, s, canvases.map(nodeOf).filter(Boolean), app.renderResult?.raw ?? null, { exposure, gamma, viewTransform, viewCurves, whiteBalance });
          for (const c of canvases) if (made.get(c.dataset.preview)) paintPreview(c, made.get(c.dataset.preview));
          settled();
        } catch (error) { for (const c of canvases) fail(c, error); }
      }, 120);
      return;
    }
    const next = () => {
      if (my !== turn) return;
      const c = canvases.shift();
      if (!c) { settled(); return; }
      try { const node = nodeOf(c); const picture = node && shaderPreview(app.doc, app.images, s, node); if (picture) paintPreview(c, picture); } catch (error) { fail(c, error); }
      setTimeout(next, 15);
    };
    setTimeout(next, 60);
  }

  const addNode = (type, at) => { const p = at ?? pointer() ?? middle(); const done = act('node.add_node', { type, x: p.x, y: p.y }); if (done) update(); return done; };

  // ─────────────── tools the operators ask for
  const tools = createNodeTools({
    app, root, svg, state, space, pointer: own.pointer, point, edgePan: (moved) => flat.edge(moved), box: sizeOfNode, curve, anchor, act, settle, rebuild, drawLinks, lastEvent: () => last,
    moved(list, link, sized = false) {
      aimed = link;
      for (const n of list) {
        const e = elOf(n.id);
        if (!e) continue;
        e.style.left = `${n.x}px`;
        e.style.top = `${n.y}px`;
        if (!sized) continue;
        e.style.width = `${n.type === 'FRAME' ? n.values.width : n.width}px`;
        if (n.type === 'FRAME') e.style.height = `${n.values.height}px`;
        for (const k of [...offsets.keys()]) if (k.startsWith(`${n.id}|`)) offsets.delete(k);
      }
      const graph = graphNow();
      if (graph?.nodes.some((n) => n.shrink)) fitFrames(graph);
      drawLinks();
    },
    nodeUnder: (e) => root.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest?.('.node:not(.frame-node)') ?? null,
    /** The socket at the pointer, or within reach of it, that a wire can end in. */
    socketAt(e, dir) {
      let best = null;
      for (const dot of e ? dots.values() : []) {
        if (dot.dataset.dir !== dir) continue;
        const r = dot.getBoundingClientRect();
        const far = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
        if (r.width && far < (best?.far ?? 9)) best = { far, node: dot.dataset.node, name: dot.dataset.socket, dir };
      }
      return best;
    },
    addAlong: (ends, e) => { point(e); menus.search(pointer(), ends); },
  });
  const menus = createNodeMenus({ app, state, space, act, op, can, selected, backdrop, middle, page, addNode, rebuild, changed, rename: () => rename(), kind: kindNow, toggleSide: () => toggleSide(), tools: () => tools });
  function toolNamed(name, p = {}) {
    if (!root.clientWidth) return false;
    const spot = () => ({ x: p.x ?? own.pointer().x, y: p.y ?? own.pointer().y });
    switch (name) {
      // What an operator has just made has to be on the screen before it can be moved.
      case 'grab': case 'resize': setTimeout(() => { rebuild(); tools[name](p); }); return true;
      case 'add': openMenu(menus.addMenu(pointer()), ...atPage()); return true;
      case 'image': { const at = spot(); if (!app.doc.images.length) return false; openMenu([{ heading: t('Image', '이미지') }, ...app.doc.images.map((x) => ({ label: x.name, icon: 'image', onClick: () => op('add_image', { name: x.id, ...at }) }))], ...atPage()); return true; }
      case 'importFile': { const at = spot(); chooseTreeFile(app.doc, ['csv', 'obj', 'ply', 'stl', 'txt', 'vdb']).then((path) => path && op('add_import_node', { files: [path], ...at })).catch((error) => app.showError(t('Could not open the file', '파일을 열 수 없습니다'), error?.message ?? error)); return true; }
      case 'link': {
        const goal = own.pointer();
        let best = null;
        for (const dot of dots.values()) { const a = anchor(dot.dataset.node, dot.dataset.dir, dot.dataset.socket); const far = a ? Math.hypot(a.x - goal.x, a.y - goal.y) : Infinity; if (far < (best?.far ?? Infinity)) best = { far, dot }; }
        return best ? tools.wire({ node: graphNow().nodes.find((n) => n.id === best.dot.dataset.node), name: best.dot.dataset.socket, dir: best.dot.dataset.dir }) : false;
      }
      case 'viewerBorder':
        if (!backdrop.place()) { backdrop.show(true); if (!backdrop.place()) return false; }
        return tools.trace(tools.boxShape, (w) => { const [a, b] = [w[0], w.at(-1)].map((q) => backdrop.share(q.x * state.zoom + state.x, q.y * state.zoom + state.y)); act('node.viewer_border', { xmin: a[0], ymin: a[1], xmax: b[0], ymax: b[1] }); backdrop.recompute(true); });
      default: return tools[name]?.(p) ?? false;
    }
  }

  function rename(id = null) {
    const graph = graphNow();
    const list = graph ? pickedNodes(app.doc, graph) : [];
    const node = id ? graph?.nodes.find((n) => n.id === id) : list.find((n) => n === activeNode(app.doc, graph)) ?? list[0];
    const body = node && elOf(node.id);
    const place = body?.querySelector('.node-head, .frame-head') ?? (node?.type === 'REROUTE' ? body : null);
    if (!place) return;
    const input = h('input', { type: 'text', className: 'text-field node-label', value: node.label ?? '', placeholder: nameOf(NODE_TYPES[node.type]), dataset: { testid: 'node-label' } });
    let done = false;
    const end = (save) => { if (done) return; done = true; if (save && (node.label ?? '') !== input.value) { if (input.value) node.label = input.value; else delete node.label; changed('Rename Node'); } input.remove(); rebuild(); };
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(true));
    place.append(input);
    input.focus();
    input.select();
  }

  // ─────────────── the view
  /** Zooms to a factor, keeping what is at p where it is. */
  const zoomTo = (zoom, p) => { const before = toWorld(p.x, p.y); state.zoom = Math.max(0.1, Math.min(3, zoom)); state.x = p.x - before.x * state.zoom; state.y = p.y - before.y * state.zoom; applyView(); };
  function frame(nodes) {
    if (!nodes.length || !root.clientWidth) return false;
    const boxes = nodes.map((n) => { const { w, h: high } = sizeOfNode(n); return [n.x, n.y, n.x + w, n.y + high]; });
    const [x0, y0, x1, y1] = [Math.min, Math.min, Math.max, Math.max].map((f, k) => f(...boxes.map((b) => b[k])));
    const [w, high] = [root.clientWidth, root.clientHeight];
    state.zoom = Math.max(0.1, Math.min(1.2, w / (x1 - x0 + 80), high / (y1 - y0 + 80)));
    state.x = (w - (x1 - x0) * state.zoom) / 2 - x0 * state.zoom;
    state.y = (high - (y1 - y0) * state.zoom) / 2 - y0 * state.zoom;
    applyView();
    return true;
  }
  const frameAll = () => frame(graphNow()?.nodes ?? []);
  const reveal = (node) => { const { w, h: high } = sizeOfNode(node); const [x, y] = [state.x + (node.x + w / 2) * state.zoom, state.y + (node.y + high / 2) * state.zoom]; if (x < 40 || y < 40 || x > root.clientWidth - 40 || y > root.clientHeight - 40) { state.x += root.clientWidth / 2 - x; state.y += root.clientHeight / 2 - y; applyView(); } };
  const toggleSide = () => side.querySelector('.side-fold')?.click();
  const flat = createFlatView(app, root, {
    uniform: true, unit: () => [1, 1], all: frameAll,
    get: () => { const z = state.zoom; return { x0: -state.x / z, x1: (root.clientWidth - state.x) / z, y0: (state.y - root.clientHeight) / z, y1: state.y / z }; },
    set: (r) => { state.zoom = Math.max(0.1, Math.min(3, root.clientWidth / (r.x1 - r.x0))); state.x = root.clientWidth / 2 - ((r.x0 + r.x1) / 2) * state.zoom; state.y = root.clientHeight / 2 + ((r.y0 + r.y1) / 2) * state.zoom; applyView(); },
    content: () => { const list = graphNow()?.nodes ?? []; if (!list.length) return null; const all = list.map((n) => { const { w, h: high } = sizeOfNode(n); return [n.x - 60, n.y - 60, n.x + w + 60, n.y + high + 60]; }); return { x0: Math.min(...all.map((b) => b[0])), x1: Math.max(...all.map((b) => b[2])), y0: -Math.max(...all.map((b) => b[3])), y1: -Math.min(...all.map((b) => b[1])) }; },
  });

  root.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    claim();
    point(e);
    if (e.target.closest('.node, .finder')) return;
    if (backdrop.press(e)) return;
    if (e.button === 2 && (e.ctrlKey || e.shiftKey)) { e.preventDefault(); (e.ctrlKey ? (e.altKey ? tools.mute : tools.cut) : tools.reroute)({ drag: e }); return; }
    if (e.button === 0 && e.ctrlKey && e.altKey) { tools.lasso({ drag: e }); return; }
    if (e.button === 0 && (e.shiftKey || e.ctrlKey) && !e.altKey) { tools.box({ drag: e }); return; }
    const [ox, oy, zoom0] = [state.x, state.y, state.zoom];
    if (flatNav(app, e, { pan: (dx, dy) => { state.x = ox + dx; state.y = oy + dy; applyView(); }, zoom: (dy) => zoomTo(zoom0 * Math.exp(-dy * 0.01), localPos(e)) })) return;
    if (e.button !== 0 || !graphNow()) return;
    // A press on nothing lets go of what is picked; dragged, it moves the view.
    const start = localPos(e);
    const win = root.ownerDocument.defaultView;
    let moved = false;
    const move = (m) => { const p = localPos(m); if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 3) return; moved = true; state.x = ox + p.x - start.x; state.y = oy + p.y - start.y; applyView(); };
    const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); if (!moved) { act('node.select', { location: [pointer().x, pointer().y], deselect_all: true }); paintSelection(); } };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  });
  root.addEventListener('pointermove', point);
  root.addEventListener('pointerenter', claim);
  root.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = flatWheel(app, e);
    if (!w) return;
    if (w.zoom) zoomTo(state.zoom * w.zoom, localPos(e)); else { state.x += w.dx; state.y += w.dy; applyView(); }
  }, { passive: false });
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!graphNow() || e.ctrlKey || e.shiftKey || tools.running()) return;
    claim();
    point(e);
    const dot = e.target.closest('.socket');
    if (dot) { openMenu(menus.socketMenu(dot), e.clientX, e.clientY); return; }
    const on = e.target.closest('.node');
    if (!on) { openMenu(menus.addMenu(pointer()), e.clientX, e.clientY); return; }
    if (!selected.has(on.dataset.id)) { act('node.select', { node: on.dataset.id }); paintSelection(); }
    openMenu(menus.nodeMenu(), e.clientX, e.clientY);
  });

  let lastKey = '';
  let sideKey = '';
  let treeSelect = null;
  const crumb = h('span', { className: 'group-crumb', dataset: { testid: 'node-crumb' } });
  function syncHeader() {
    const s = spaceFor();
    const hosts = s?.hosts ?? [];
    const go = (i) => () => { state.groupPath = s.path.slice(0, state.group ? i : i + 1); own.entered(); };
    crumb.replaceChildren(...(hosts.length ? [h('span', null, `${t('Group', '그룹')}: `), ...hosts.flatMap((host, i) => [i ? icon('right', 9) : null, h('button', { type: 'button', className: 'crumb', title: t('Go to this group', '이 그룹으로'), onClick: go(i) }, host.group.name)]).filter(Boolean)] : []));
    if (!treeSelect) return;
    const groups = app.doc.nodeGroups ?? [];
    const alone = [...toolGroups(app.doc, true).map((g) => [`GROUP:${g.id}`, `${t('Tool', '도구')}: ${g.name}`])];
    const value = state.group ? `GROUP:${state.group}` : state.tree;
    if (state.group && !alone.some(([id]) => id === value)) alone.push([value, `${t('Group', '그룹')}: ${groups.find((g) => g.id === state.group)?.name ?? ''}`]);
    const made = select({ value, options: [...KIND_NAMES(), ...alone], testid: 'node-tree', onChange: (v) => { if (v.startsWith('GROUP:')) { op('group_open', { name: v.slice(6) }); return; } state.tree = v; state.groupPath = []; delete state.group; lastKey = ''; claim(); update(); syncHeader(); } });
    // A kind of tree an add-on made: which tree of it, and a new one.
    const custom = isCustomTree(state.tree) && !state.group ? h('span', { className: 'node-tree-pick' },
      customTrees(app.doc, state.tree).length ? select({ value: activeCustomTree(app.doc, state.tree)?.id, options: customTrees(app.doc, state.tree).map((g) => [g.id, g.name]), testid: 'node-custom-tree', onChange: (id) => { (app.doc.activeTrees ??= {})[state.tree] = id; lastKey = ''; app.commitSelection(); update(); syncHeader(); } }) : null,
      h('button', { type: 'button', className: 'hdr-btn', title: t('New tree of this kind', '이 종류의 새 트리'), dataset: { testid: 'node-custom-new' }, onClick: () => { claim(); app.op('node.new_node_tree', { type: state.tree }); lastKey = ''; update(); syncHeader(); } }, icon('add', 13))) : h('span', { className: 'node-tree-pick' });
    const both = h('span', { className: 'node-tree-select' }, made, custom);
    if (both.outerHTML === treeSelect.outerHTML && made.value === treeSelect.querySelector('select')?.value) return;
    treeSelect.replaceWith(both);
    treeSelect = both;
  }
  function update() {
    if (app.widgetActive(root) || tools.running()) return;
    if (state.group && !(app.doc.nodeGroups ?? []).some((g) => g.id === state.group)) delete state.group;
    const s = spaceFor();
    if (s && s.path.length !== state.groupPath.length) state.groupPath = s.path;
    // Add-ons that come and go bring kinds of trees and nodes with them.
    const kinds = [...TREE_TYPES.keys()].join();
    const key = s ? JSON.stringify([s.kind, s.path, s.graph, kinds]) : `none:${JSON.stringify(missing())}:${kinds}`;
    if (key !== lastKey) { lastKey = key; buildNodes(); applyView(); syncHeader(); } else { drawLinks(); paintSelection(); }
    backdrop.update(s, key);
    notes.sync();
    if (state.nodeSideCollapsed || app.widgetActive(side)) return;
    const now = JSON.stringify([key, ids(), s && activeNode(app.doc, s.graph)?.id, state.backdrop, state.backZoom, state.backX, state.backY, app.doc.compositorBorder, app.settings.nodeSnap, app.settings.nodeAutoOffset, s?.hosts.at(-1)?.group.graph.interface, app.ctx.nodeColorPresets, notes.key()]);
    if (now === sideKey) return;
    sideKey = now;
    sideBody.replaceChildren(...nodePanels(app, { space: s, state, changed, rebuild, op, can, backdrop, nodeProps: (node) => (node.collapsed || node.hideOptions ? nodeProps(node, NODE_TYPES[node.type], s.graph, s.kind) : []) }), ...notes.panels(), ...addonPanelSections(app, 'NODE_EDITOR'));
  }
  applyView();
  buildNodes();

  return {
    update,
    header(hdr) {
      treeSelect = h('span');
      const tool = (title, testid, onClick, ...kids) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid }, onClick }, ...kids);
      hdr.append(
        treeSelect,
        menuTitle(t('View', '뷰'), flat.withItems(menus.viewMenu), 'menu-node-view'),
        menuTitle(t('Node', '노드'), () => (!space() ? [{ label: t('No node tree', '노드 트리 없음'), disabled: true }] : selected.size ? menus.nodeMenu() : menus.plainMenu()), 'menu-node-node'),
        menuTitle(t('Add', '추가'), () => menus.addMenu(null), 'menu-node-add'),
        tool(t('Delete selected nodes (X)', '선택 노드 삭제 (X)'), 'node-delete', () => op('delete'), icon('delete', 13)),
        tool(t('Make a group of the selected nodes (Ctrl+G)', '선택한 노드를 그룹으로 (Ctrl+G)'), 'node-group', () => op('group_make'), 'G+'),
        tool(t('Ungroup (Alt+G)', '그룹 풀기 (Alt+G)'), 'node-ungroup', () => op('group_ungroup'), 'G-'),
        tool(t('Enter or leave a group (Tab)', '그룹 안으로 들어가기·나오기 (Tab)'), 'node-tab', () => op('group_edit'), 'Tab'),
        crumb,
      );
      syncHeader();
    },
    syncHeader,
    onKey(e) {
      claim();
      if (flat.onKey(e)) return true;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      const key = e.key.toLowerCase();
      if (e.key === 'F2') { rename(); return true; }
      if (key === 'escape') return backdrop.stopPicking();
      if (plain && key === 'n' && !e.shiftKey) { toggleSide(); return true; }
      if (plain && key === 'a' && e.shiftKey) { if (graphNow()) openMenu(menus.addMenu(pointer()), ...atPage()); return true; }
      if (plain && key === 'p') { if (!spaceFor()?.hosts.length || !selected.size) return false; openMenu(menus.separateMenu(), ...atPage()); return true; }
      const digit = /^Digit([1-9])$/.exec(e.code ?? '')?.[1];
      if (digit && !e.altKey && !e.shiftKey && VIEWED.includes(kindNow())) { const id = e.ctrlKey ? 'viewer_shortcut_set' : 'viewer_shortcut_get'; if (can(id)) op(id, { viewer_index: Number(digit) }); return true; }
      const hit = nodeKey(e);
      if (!hit) return false;
      if (can(hit[0])) op(...hit);
      return true;
    },
    dispose() { notes.dispose(); tools.stop(); flat.dispose(); turn++; backdrop.dispose(); holder.remove(); if (app.ctx.nodeSpace === own) app.ctx.nodeSpace = { state: { tree: state.tree, groupPath: [] } }; },
    api: {
      duplicateNodes: () => { act('node.duplicate'); rebuild(); }, copyNodes: () => act('node.clipboard_copy'), pasteNodes: () => { act('node.clipboard_paste'); rebuild(); }, frameSelected: () => { act('node.join'); rebuild(); }, leaveFrame: () => { act('node.detach'); rebuild(); }, muteSelected: () => { act('node.mute_toggle'); rebuild(); },
      groupSelected: () => { act('node.group_make'); rebuild(); }, ungroupSelected: () => { act('node.group_ungroup'); rebuild(); }, enterGroup: () => { const n = pickedNodes(app.doc, graphNow() ?? { nodes: [] }).find((x) => x.type === 'GROUP'); return Boolean(n) && act('node.group_edit', { node: n.id }); }, exitGroup: () => act('node.group_edit', { exit: true }),
      state, current, addNode, frameAll, selected, redrawLinks: drawLinks, rebuild, backdrop, tools, menus,
    },
  };
}

/** The corners of the smallest shape without dents round some places. */
function hull(points) {
  const list = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (all) => { const out = []; for (const p of all) { while (out.length > 1 && turn(out.at(-2), out.at(-1), p) <= 0) out.pop(); out.push(p); } out.pop(); return out; };
  return [...half(list), ...half([...list].reverse())];
}
