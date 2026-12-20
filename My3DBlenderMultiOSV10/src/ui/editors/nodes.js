// The Node Editor: shader, world, geometry and compositor trees. Nodes are DOM elements in a pannable, zoomable world,
// links an SVG layer behind them. Drag a socket to link, drag a head to move, X deletes, Shift+A adds.
import { activeObject, getMaterial } from '../../core/doc.js';
import * as freestyle from '../../core/freestyle.js';
import { NODE_TYPES, addLink, createGroupNode, createNode, hsvToRgb, makeGroup, nodeSockets, nodesForKind, rgbToHsv, syncGroupInstances, ungroup, wouldCycle } from '../../core/nodes.js';
import { syncRenderLayers } from '../../core/passes.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { menuTitle, openMenu } from '../menus.js';
import { rampAt } from '../../core/nodes-shade.js';
import { nodeFields, rampField, scriptField, socketField } from '../nodefields.js';
import { button, colorField, emptyNote, numField, select, textField } from '../widgets.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { curveWidget } from '../curvewidget.js';
import { clipNodeProps } from './clipnodes.js';

const NS = 'http://www.w3.org/2000/svg';
const SOCKET_COLOR = { VALUE: '#a1a1a1', COLOR: '#c7c729', VECTOR: '#6363c7', SHADER: '#63c763', GEOMETRY: '#00d6a3', IMAGE: '#c7a229', INT: '#598c5c', BOOLEAN: '#cca6d6', STRING: '#70b2ff', ROTATION: '#a663c7', MATRIX: '#b83385', MENU: '#666666', OBJECT: '#ed9e5c', COLLECTION: '#f5f5f5', MATERIAL: '#eb7582', TEXTURE: '#9e4fa3', BUNDLE: '#c7c7c7', CLOSURE: '#8fb3a5' };
let copied = null; // nodes and links taken by Ctrl+C, shared by all node editors

export function createNodeEditor(app, el, area) {
  const state = area.state ??= { tree: area.tree ?? 'SHADER', x: 40, y: 40, zoom: 1 };
  const root = h('div', { className: 'node-editor', dataset: { testid: 'node-editor' } });
  const world = h('div', { className: 'node-world' });
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'node-links');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  world.append(svg);
  const nodesLayer = h('div');
  world.append(nodesLayer);
  root.append(world);
  el.append(root);
  const selected = new Set();
  let mouse = { x: 100, y: 100 };

  /** The tree being edited: the owner's, or the group it has been entered into (Tab). */
  const current = () => {
    const base = baseTree();
    if (!base.graph) return base;
    let { graph } = base;
    const trail = [];
    for (const id of state.groupPath ?? []) {
      const node = graph.nodes.find((n) => n.id === id && n.type === 'GROUP');
      if (!node) { state.groupPath = trail; break; }
      trail.push(id);
      graph = node.group.graph;
    }
    return { ...base, graph };
  };
  const groupNodeAtPath = () => {
    let { graph } = baseTree();
    let node = null;
    for (const id of state.groupPath ?? []) { node = graph?.nodes.find((n) => n.id === id); graph = node?.group?.graph; }
    return node;
  };
  const exitGroup = () => {
    const node = groupNodeAtPath();
    if (!node) return;
    syncGroupInstances(app.doc, node.group);
    state.groupPath = state.groupPath.slice(0, -1);
    selected.clear();
    app.changed('Edit Group', true);
    lastGraphKey = '';
    update();
    frameAll();
    syncHeader();
  };
  const enterGroup = () => {
    const graph = current().graph;
    const node = graph?.nodes.find((n) => selected.has(n.id) && n.type === 'GROUP');
    if (!node) return false;
    state.groupPath = [...(state.groupPath ?? []), node.id];
    selected.clear();
    lastGraphKey = '';
    update();
    frameAll();
    syncHeader();
    return true;
  };
  const groupSelected = () => {
    const graph = current().graph;
    if (!graph || !selected.size) return;
    const taken = new Set((app.doc.nodeGroups ?? []).map((g) => g.name));
    let name = 'NodeGroup';
    for (let i = 1; taken.has(name); i++) name = `NodeGroup.${String(i).padStart(3, '0')}`;
    const node = makeGroup(graph, [...selected], name);
    if (!node) return;
    syncGroupInstances(app.doc, node.group);
    selected.clear();
    selected.add(node.id);
    app.changed('Make Group', true);
    update();
  };
  const ungroupSelected = () => {
    const graph = current().graph;
    const node = graph?.nodes.find((n) => selected.has(n.id) && n.type === 'GROUP');
    if (!node || !ungroup(graph, node.id)) return;
    selected.clear();
    app.changed('Ungroup', true);
    update();
  };
  const baseTree = () => {
    const doc = app.doc;
    const obj = activeObject(doc);
    if (state.tree === 'WORLD') return doc.world.useNodes ? { graph: doc.world.nodes, owner: doc.world } : { need: 'world.use_nodes', label: t('Use World Nodes', '월드 노드 사용') };
    if (state.tree === 'COMPOSITOR') return doc.compositor ? { graph: doc.compositor } : { need: 'compositor.use_nodes', label: t('Use Compositor Nodes', '컴포지터 노드 사용') };
    if (state.tree === 'LIGHT') {
      if (obj?.type !== 'LIGHT') return { none: t('Select a light', '조명을 선택하세요') };
      return obj.data.useNodes && obj.data.nodes ? { graph: obj.data.nodes, owner: obj.data } : { need: 'light.use_nodes', label: t('Use Light Nodes', '조명 노드 사용') };
    }
    if (state.tree === 'LINESTYLE') {
      const style = freestyle.activeLineStyle?.(doc);
      if (!style) return { none: t('The view layer has no line set', '뷰 레이어에 선 세트가 없습니다') };
      return style.useNodes && style.nodes ? { graph: style.nodes, owner: style } : { need: 'linestyle.use_nodes', label: t('Use Line Style Nodes', '선 스타일 노드 사용') };
    }
    if (state.tree === 'GEOMETRY') {
      const mod = obj?.modifiers?.find((m) => m.type === 'NODES');
      if (mod) return { graph: mod.graph };
      if (obj?.type === 'MESH' && app.canRun('object.modifier_add')) return { need: 'object.modifier_add', props: { type: 'NODES' }, label: t('New Geometry Nodes', '새 지오메트리 노드') };
      return { none: t('Select a mesh object in Object Mode', '오브젝트 모드에서 메시 오브젝트를 선택하세요') };
    }
    const id = obj?.materials?.find(Boolean);
    const mat = id ? getMaterial(doc, id) : null;
    if (!mat) return { none: t('The active object has no material', '활성 오브젝트에 재질이 없습니다') };
    return mat.useNodes && mat.nodes ? { graph: mat.nodes, owner: mat } : { need: 'material.use_nodes', label: t('Use Nodes', '노드 사용') };
  };

  const notice = h('div', { style: { position: 'absolute', inset: 0, display: 'none', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '8px' } });
  root.append(notice);
  const socketEls = new Map();

  const applyView = () => { world.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.zoom})`; };
  const toWorld = (x, y) => ({ x: (x - state.x) / state.zoom, y: (y - state.y) / state.zoom });
  const localPos = (e) => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const inputControl = (graph, node, socket) => {
    const linked = graph.links.some((l) => l.to === node.id && l.in === socket.name);
    const name = h('span', { className: `sock-name${linked ? ' linked' : ''}`, title: socket.name }, socket.name);
    const field = linked ? null : socketField(node, socket, (label, final) => app.changed(label, final));
    if (!field) return [name];
    if (field.classList.contains('vec-field')) return [h('div', { className: 'sock-vector' }, name, field)];
    name.classList.add('with-field');
    return [name, field];
  };
  /** Draws the nodes anew even while one of their fields has the keyboard: its choice may have changed which sockets there are. */
  const reshape = () => { const on = root.ownerDocument.activeElement; if (on && root.contains(on)) on.blur(); lastGraphKey = ''; buildNodes(); applyView(); };

  const nodeProps = (node, spec) => {
    const out = [];
    out.push(...nodeFields(app, node, spec, { changed: (label, final) => app.changed(label, final), reshape }));
    out.push(...clipNodeProps(app, node));
    if (node.type === 'SCRIPT_OSL') out.push(...scriptField(app, node, { changed: (label, final) => app.changed(label, final), reshape }));
    if (node.type === 'OUTPUT_AOV') { const names = (app.doc.viewLayers?.[0]?.aovs ?? []).map((a) => a.name); if (node.values.name && !names.includes(node.values.name)) names.unshift(node.values.name); out.push(h('div', { className: 'node-row' }, select({ value: node.values.name ?? '', options: [['', t('(choose a pass)', '(패스 선택)')], ...names.map((x) => [x, x])], testid: 'node-OUTPUT_AOV-name', onChange: (v) => { node.values.name = v; app.changed('AOV', true); } }))); }
    if (node.type === 'CMP_CRYPTOMATTE') out.push(h('div', { className: 'node-row' }, textField({ value: node.values.matteId ?? '', placeholder: t('Names, by commas', '이름, 쉼표로'), testid: 'node-CMP_CRYPTOMATTE-matteId', onChange: (v) => { node.values.matteId = v; app.changed('Cryptomatte', true); } })));
    if (node.type === 'CMP_CURVES') out.push(curveWidget(node, (final) => app.changed('Node Curve', final)));
    if (node.type === 'VALUE') out.push(h('div', { className: 'node-row' }, numField({ value: node.values.value ?? 0.5, step: 0.05, testid: 'node-VALUE-value', onChange: (v, final) => { node.values.value = v; app.changed('Node Value', final); } })));
    if (node.type === 'RGB') out.push(h('div', { className: 'node-row' }, colorField({ value: node.values.color ?? [0.5, 0.5, 0.5], onChange: (v, final) => { node.values.color = v; app.changed('Node Value', final); } })));
    if (node.type === 'TEX_IMAGE') out.push(h('div', { className: 'node-row' }, select({ value: node.values.image, options: [[null, t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], onChange: (v) => { node.values.image = v || null; app.changed('Node Image', true); } })));
    if (node.type === 'COLOR_RAMP') out.push(rampField(node, (f) => rampAt(node.values, f, { rgbToHsv, hsvToRgb }), { changed: (label, final) => app.changed(label, final), reshape }));
    return out;
  };

  const socketDot = (node, name, type, dir) => {
    const dot = h('span', { className: `socket ${dir} sock-${type}`, dataset: { node: node.id, socket: name, dir, type, testid: `socket-${node.type}-${dir}-${name}` } });
    socketEls.set(`${node.id}|${dir}|${name}`, dot);
    dot.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const graph = current().graph;
      startLinkDrag(graph, node, name, dir, e);
    });
    return dot;
  };

  let linkDrag = null;
  const tempLink = document.createElementNS(NS, 'path');
  tempLink.setAttribute('class', 'node-link');
  tempLink.setAttribute('stroke', '#fff');
  tempLink.setAttribute('stroke-dasharray', '4 3');

  const socketPos = (key) => {
    const dot = socketEls.get(key);
    if (!dot) return null;
    const a = dot.getBoundingClientRect();
    const b = root.getBoundingClientRect();
    return toWorld(a.left + a.width / 2 - b.left, a.top + a.height / 2 - b.top);
  };
  const curve = (a, b) => {
    const k = Math.max(30, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`;
  };
  const drawLinks = () => {
    const graph = current().graph;
    while (svg.firstChild) svg.firstChild.remove();
    if (!graph) return;
    for (const l of graph.links) {
      const [a, b] = [socketPos(`${l.from}|out|${l.out}`), socketPos(`${l.to}|in|${l.in}`)];
      if (!a || !b) continue;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', `node-link${graph.nodes.some((n) => n.muted && (n.id === l.from || n.id === l.to)) ? ' muted' : ''}`);
      path.setAttribute('d', curve(a, b));
      path.setAttribute('stroke', socketEls.get(`${l.from}|out|${l.out}`)?.dataset.type ? SOCKET_COLOR[socketEls.get(`${l.from}|out|${l.out}`).dataset.type] : '#aaa');
      svg.append(path);
    }
    if (linkDrag) svg.append(tempLink);
  };

  function startLinkDrag(graph, node, name, dir, e) {
    // Dragging from a linked input picks up its link.
    let from = dir === 'out' ? { node: node.id, socket: name } : null;
    if (dir === 'in') {
      const existing = graph.links.find((l) => l.to === node.id && l.in === name);
      if (existing) {
        from = { node: existing.from, socket: existing.out };
        graph.links = graph.links.filter((l) => l !== existing);
        drawLinks();
      }
    }
    linkDrag = { from, to: dir === 'in' && !from ? { node: node.id, socket: name } : null };
    const win = root.ownerDocument.defaultView;
    const anchorKey = from ? `${from.node}|out|${from.socket}` : `${node.id}|in|${name}`;
    const move = (m) => {
      const p = localPos(m);
      const w = toWorld(p.x, p.y);
      const anchor = socketPos(anchorKey);
      tempLink.setAttribute('d', from ? curve(anchor, w) : curve(w, anchor));
      if (!tempLink.parentNode) svg.append(tempLink);
    };
    const up = (m) => {
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      tempLink.remove();
      const under = root.ownerDocument.elementFromPoint(m.clientX, m.clientY);
      const target = under?.closest?.('.socket');
      const drag = linkDrag;
      linkDrag = null;
      if (target) {
        const { node: nid, socket, dir: d } = target.dataset;
        const out = drag.from && d === 'in' ? { from: drag.from.node, out: drag.from.socket, to: nid, input: socket } : drag.to && d === 'out' ? { from: nid, out: socket, to: drag.to.node, input: drag.to.socket } : null;
        if (out && out.from !== out.to && !wouldCycle(graph, out.from, out.to)) { addLink(graph, out.from, out.out, out.to, out.input); dressReroutes(graph); }
      }
      app.changed('Link Nodes', true);
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
    move(e);
  }

  /** Reroutes take the kind of what comes into them, one after another. */
  const dressReroutes = (graph) => {
    const of = (id, name) => nodeSockets(graph.nodes.find((n) => n.id === id) ?? {}).outputs.find((s) => s.name === name)?.type;
    for (let round = 0; round < 64; round++) {
      let moved = false;
      for (const l of graph.links) {
        const to = graph.nodes.find((n) => n.id === l.to);
        const type = to?.type === 'REROUTE' && of(l.from, l.out);
        if (type && to.values.type !== type) { to.values.type = type; moved = true; }
      }
      if (!moved) break;
    }
  };
  const paintSelection = () => nodesLayer.querySelectorAll('.node').forEach((n) => n.classList.toggle('selected', selected.has(n.dataset.id)));
  /** Pressing `grip` picks the node and, dragged, moves what is selected, with everything inside a selected frame. */
  const movable = (graph, node, grip) => grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    app.setActiveArea(area);
    if (e.shiftKey) { if (selected.has(node.id)) selected.delete(node.id); else selected.add(node.id); } else if (!selected.has(node.id)) { selected.clear(); selected.add(node.id); }
    paintSelection();
    const start = localPos(e);
    const inFrame = (n) => { for (let id = n.frame, k = 0; id && k < 64; k++) { if (selected.has(id)) return true; id = graph.nodes.find((x) => x.id === id)?.frame; } return false; };
    const origin = graph.nodes.filter((n) => selected.has(n.id) || inFrame(n)).map((n) => ({ n, x: n.x, y: n.y }));
    const win = root.ownerDocument.defaultView;
    let moved = false;
    const move = (m) => {
      const p = localPos(m);
      const [dx, dy] = [(p.x - start.x) / state.zoom, (p.y - start.y) / state.zoom];
      if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
      for (const o of origin) {
        o.n.x = o.x + dx;
        o.n.y = o.y + dy;
        const el2 = nodesLayer.querySelector(`[data-id="${o.n.id}"]`);
        if (el2) { el2.style.left = `${o.n.x}px`; el2.style.top = `${o.n.y}px`; }
      }
      drawLinks();
    };
    const up = () => {
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      if (moved) app.commit('Move Nodes');
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  });
  const buildFrame = (graph, node) => {
    const v = node.values;
    const head = h('div', { className: 'frame-head' }, node.label || t('Frame', '프레임'));
    const grip = h('span', { className: 'frame-grip', title: t('Drag to resize', '끌어서 크기 조절') });
    const box = h('div', { className: `node frame-node${selected.has(node.id) ? ' selected' : ''}`, style: { left: `${node.x}px`, top: `${node.y}px`, width: `${v.width}px`, height: `${v.height}px`, background: `rgba(${v.color.map((x) => Math.round(Math.max(0, Math.min(1, x)) ** (1 / 2.2) * 255)).join(',')},.55)` }, dataset: { id: node.id, type: 'FRAME', testid: 'node-FRAME' } }, head, grip);
    movable(graph, node, head);
    grip.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const [x, y, w0, h0] = [e.clientX, e.clientY, v.width, v.height];
      const win = root.ownerDocument.defaultView;
      const move = (m) => { v.width = Math.max(120, w0 + (m.clientX - x) / state.zoom); v.height = Math.max(60, h0 + (m.clientY - y) / state.zoom); box.style.width = `${v.width}px`; box.style.height = `${v.height}px`; };
      const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); app.commit('Resize Frame'); };
      win.addEventListener('pointermove', move);
      win.addEventListener('pointerup', up);
    });
    return box;
  };
  const buildNodes = () => {
    socketEls.clear();
    nodesLayer.replaceChildren();
    const info = current();
    const graph = info.graph;
    notice.style.display = graph ? 'none' : 'flex';
    world.style.display = graph ? '' : 'none';
    if (!graph) {
      notice.replaceChildren(info.none ? emptyNote(info.none) : button(info.label, () => app.op(info.need, info.props ?? {}), { className: 'primary', icon: 'add', testid: 'node-use' }));
      return;
    }
    nodesLayer.append(...graph.nodes.filter((n) => n.type === 'FRAME').map((n) => buildFrame(graph, n)));
    for (const node of graph.nodes) {
      const spec = NODE_TYPES[node.type];
      if (!spec || node.type === 'FRAME') continue;
      if (node.type === 'REROUTE') {
        const { type } = node.values;
        const dot = h('div', { className: `node reroute${selected.has(node.id) ? ' selected' : ''}`, title: node.label || nameOf(spec), style: { left: `${node.x}px`, top: `${node.y}px` }, dataset: { id: node.id, type: node.type, testid: 'node-REROUTE' } }, socketDot(node, 'Input', type, 'in'), socketDot(node, 'Output', type, 'out'));
        movable(graph, node, dot);
        nodesLayer.append(dot);
        continue;
      }
      const name = node.label || nameOf(spec);
      const fold = h('button', { type: 'button', className: `node-fold${node.collapsed ? ' closed' : ''}`, title: node.collapsed ? t('Expand (H)', '펼치기 (H)') : t('Collapse (H)', '접기 (H)'), onPointerdown: (e) => e.stopPropagation(), onClick: () => { node.collapsed = !node.collapsed; app.changed('Collapse Node', true); reshape(); } }, icon('down', 9));
      const head = h('div', { className: `node-head head-${spec.cat.replace(/\s/g, '')}`, title: node.label ? `${name} (${nameOf(spec)})` : name }, fold, node.muted ? icon('node-mute', 11) : null, h('span', null, name));
      const box = h('div', { className: `node${selected.has(node.id) ? ' selected' : ''}${node.muted ? ' muted' : ''}${node.collapsed ? ' collapsed' : ''}`, style: { left: `${node.x}px`, top: `${node.y}px` }, dataset: { id: node.id, type: node.type, testid: `node-${node.type}` } }, head);
      if (node.type === 'CMP_RENDER_LAYERS') syncRenderLayers(app.doc, graph);
      const sockets = nodeSockets(node);
      if (node.collapsed) {
        // Folded, a node is its head with the sockets that are in use along its sides.
        const side = (list, dir) => { const used = list.filter((s) => graph.links.some((l) => (dir === 'in' ? l.to === node.id && l.in === s.name : l.from === node.id && l.out === s.name))); const all = used.length ? used : list.slice(0, 1); return all.map((s, i) => { const dot = socketDot(node, s.name, s.type, dir); dot.title = s.name; dot.style.top = `${((i + 1) / (all.length + 1)) * 100}%`; return dot; }); };
        const most = Math.max(1, ...['in', 'out'].map((d) => side(d === 'in' ? sockets.inputs : sockets.outputs, d).length));
        box.style.height = `${Math.max(23, most * 13)}px`;
        box.append(...side(sockets.inputs, 'in'), ...side(sockets.outputs, 'out'));
        movable(graph, node, head);
        nodesLayer.append(box);
        continue;
      }
      for (const out of sockets.outputs) box.append(h('div', { className: 'node-row out' }, h('span', { className: 'sock-name' }, out.name), socketDot(node, out.name, out.type, 'out')));
      box.append(...nodeProps(node, spec));
      if (node.type === 'GROUP') box.append(h('div', { className: 'node-row group-name' }, node.group?.name ?? ''));
      for (const input of sockets.inputs) box.append(h('div', { className: 'node-row' }, socketDot(node, input.name, input.type, 'in'), ...inputControl(graph, node, input)));
      movable(graph, node, head);
      nodesLayer.append(box);
    }
    drawLinks();
  };

  const addMenu = (at) => {
    const kind = state.tree;
    const cats = new Map();
    for (const spec of nodesForKind(kind)) {
      if (!cats.has(spec.cat)) cats.set(spec.cat, []);
      cats.get(spec.cat).push(spec);
    }
    const CAT_KO = { Output: '출력', Shader: '셰이더', Input: '입력', Texture: '텍스처', Color: '색', Converter: '변환', Vector: '벡터', Group: '그룹', Geometry: '지오메트리', 'Mesh Primitives': '메시 프리미티브', Mesh: '메시', Point: '점', Instances: '인스턴스', Filter: '필터', Layout: '정리' };
    const menu = [...cats].map(([cat, list]) => ({
      label: t(cat, CAT_KO[cat] ?? cat),
      items: list.map((spec) => ({ label: nameOf(spec), testid: `add-node-${spec.id}`, onClick: () => addNode(spec.id, at) })),
    }));
    const groups = (app.doc.nodeGroups ?? []).filter((g) => g.graph.kind === current().graph?.kind && g.id !== groupNodeAtPath()?.group?.id);
    if (groups.length) menu.push({ label: t('Node Groups', '노드 그룹'), testid: 'add-node-groups', items: groups.map((g) => ({ label: g.name, testid: `add-group-${g.name}`, onClick: () => { const p = at ?? toWorld(mouse.x, mouse.y); current().graph.nodes.push(createGroupNode(g, p.x, p.y)); app.changed('Add Group', true); update(); } })) });
    return menu;
  };
  const addNode = (type, at) => {
    const graph = current().graph;
    if (!graph) return;
    const p = at ?? toWorld(mouse.x, mouse.y);
    const node = createNode(type, p.x, p.y);
    graph.nodes.push(node);
    selected.clear();
    selected.add(node.id);
    app.changed('Add Node', true);
    update();
  };
  /** What can be done with the selected nodes; what cannot is left out. */
  const nodeMenu = () => {
    const list = picked();
    const real = list.filter((n) => n.type !== 'FRAME' && n.type !== 'REROUTE');
    const row = (name, label, shortcut, onClick, show = true) => (show ? { icon: name, label, shortcut, testid: `node-menu-${name}`, onClick } : null);
    return [
      row('duplicate', t('Duplicate', '복제'), 'Shift+D', duplicateNodes),
      row('copy', t('Copy', '복사'), 'Ctrl+C', copyNodes),
      row('paste', t('Paste', '붙여넣기'), 'Ctrl+V', () => pasteNodes(), Boolean(copied)),
      row('rename', t('Rename…', '이름 바꾸기…'), 'F2', renameNode, list.length === 1 && list[0].type !== 'REROUTE'),
      row('node-mute', real.every((n) => n.muted) ? t('Unmute', '음소거 해제') : t('Mute', '음소거'), 'M', () => flip('muted', 'Mute Nodes'), real.length > 0),
      row('collapse', real.every((n) => n.collapsed) ? t('Expand', '펼치기') : t('Collapse', '접기'), 'H', () => flip('collapsed', 'Collapse Nodes'), real.length > 0),
      row('node-frame', t('Put in a Frame', '프레임에 넣기'), 'Ctrl+J', frameSelected),
      row('leave-frame', t('Take out of the Frame', '프레임에서 꺼내기'), 'Alt+P', leaveFrame, list.some((n) => n.frame)),
      row('group', t('Make Group', '그룹 만들기'), 'Ctrl+G', groupSelected, real.length > 0),
      row('ungroup', t('Ungroup', '그룹 풀기'), 'Alt+G', ungroupSelected, list.some((n) => n.type === 'GROUP')),
      row('delete', t('Delete', '삭제'), 'X', deleteSelected),
    ].filter(Boolean);
  };
  const deleteSelected = () => {
    const graph = current().graph;
    if (!graph || !selected.size) return;
    graph.nodes = graph.nodes.filter((n) => !selected.has(n.id));
    for (const n of graph.nodes) if (selected.has(n.frame)) delete n.frame;
    graph.links = graph.links.filter((l) => !selected.has(l.from) && !selected.has(l.to));
    selected.clear();
    app.changed('Delete Nodes', true);
    update();
  };

  const picked = () => current().graph?.nodes.filter((n) => selected.has(n.id)) ?? [];
  const flip = (key, label) => { const list = picked().filter((n) => n.type !== 'FRAME' && n.type !== 'REROUTE'); if (!list.length) return; const on = !list.every((n) => n[key]); for (const n of list) n[key] = on; app.changed(label, true); reshape(); };
  const selectAll = (on) => { selected.clear(); if (on) for (const n of current().graph?.nodes ?? []) selected.add(n.id); paintSelection(); };
  const copyNodes = () => { const graph = current().graph; if (!graph || !selected.size) return; copied = structuredClone({ kind: graph.kind ?? state.tree, nodes: picked(), links: graph.links.filter((l) => selected.has(l.from) && selected.has(l.to)) }); };
  const pasteNodes = (offset = 30) => {
    const graph = current().graph;
    if (!graph || !copied) return;
    const fits = new Set(nodesForKind(state.tree).map((s) => s.id));
    const ids = new Map();
    for (const n of copied.nodes) {
      if (!fits.has(n.type) && n.type !== 'GROUP' && copied.kind !== (graph.kind ?? state.tree)) continue;
      const made = { ...structuredClone(n), id: createNode(n.type).id, x: n.x + offset, y: n.y + offset };
      ids.set(n.id, made.id);
      graph.nodes.push(made);
    }
    for (const n of graph.nodes) if ([...ids.values()].includes(n.id) && n.frame) n.frame = ids.get(n.frame) ?? (graph.nodes.some((x) => x.id === n.frame) ? n.frame : undefined);
    for (const l of copied.links) if (ids.has(l.from) && ids.has(l.to)) graph.links.push({ ...l, from: ids.get(l.from), to: ids.get(l.to) });
    selected.clear();
    for (const id of ids.values()) selected.add(id);
    app.changed('Paste Nodes', true);
    reshape();
  };
  const duplicateNodes = () => { const keep = copied; copyNodes(); pasteNodes(); copied = keep; };
  const frameSelected = () => {
    const graph = current().graph;
    const list = picked();
    if (!graph || !list.length) return;
    const sizes = list.map((n) => { const el2 = nodesLayer.querySelector(`[data-id="${n.id}"]`); return [n.x, n.y, n.x + (el2?.offsetWidth ?? 214), n.y + (el2?.offsetHeight ?? 150)]; });
    const [x0, y0, x1, y1] = [Math.min(...sizes.map((r) => r[0])), Math.min(...sizes.map((r) => r[1])), Math.max(...sizes.map((r) => r[2])), Math.max(...sizes.map((r) => r[3]))];
    const frame = createNode('FRAME', x0 - 20, y0 - 34, { width: x1 - x0 + 40, height: y1 - y0 + 54 });
    const outer = list.every((n) => n.frame === list[0].frame) ? list[0].frame : undefined;
    if (outer) frame.frame = outer;
    for (const n of list) n.frame = frame.id;
    graph.nodes.unshift(frame);
    selected.clear();
    selected.add(frame.id);
    app.changed('Frame Nodes', true);
    reshape();
  };
  const leaveFrame = () => { const graph = current().graph; const list = picked().filter((n) => n.frame); if (!list.length) return; for (const n of list) { const up = graph.nodes.find((x) => x.id === n.frame)?.frame; if (up) n.frame = up; else delete n.frame; } app.changed('Leave Frame', true); reshape(); };
  const renameNode = (at) => {
    const node = picked()[0];
    const el2 = node && nodesLayer.querySelector(`[data-id="${node.id}"] :is(.node-head, .frame-head)`);
    if (!el2) return;
    const input = h('input', { type: 'text', className: 'text-field node-label', value: node.label ?? '', placeholder: nameOf(NODE_TYPES[node.type]), dataset: { testid: 'node-label' } });
    let done = false;
    const end = (save) => { if (done) return; done = true; if (save && (node.label ?? '') !== input.value) { if (input.value) node.label = input.value; else delete node.label; app.changed('Rename Node', true); } input.remove(); reshape(); };
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(true));
    el2.append(input);
    input.focus();
    input.select();
    void at;
  };
  /** Follows the pointer from a press on the background; `done` gets the way it went, in places of the tree. */
  const trace = (e, shape, done) => {
    const win = root.ownerDocument.defaultView;
    const way = [toWorld(localPos(e).x, localPos(e).y)];
    const line = document.createElementNS(NS, 'path');
    line.setAttribute('class', 'node-trace');
    const move = (m) => { const p = localPos(m); way.push(toWorld(p.x, p.y)); line.setAttribute('d', shape(way)); if (!line.parentNode) svg.append(line); };
    const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); line.remove(); done(way); };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  };
  const boxSelect = (e) => trace(e, (w) => { const [a, b] = [w[0], w.at(-1)]; return `M${a.x},${a.y}H${b.x}V${b.y}H${a.x}Z`; }, (w) => {
    const [a, b] = [w[0], w.at(-1)];
    for (const n of current().graph?.nodes ?? []) {
      const el2 = nodesLayer.querySelector(`[data-id="${n.id}"]`);
      if (!el2) continue;
      const [x1, y1] = [n.x + el2.offsetWidth, n.y + el2.offsetHeight];
      const [l, r, o, u] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
      if (n.type === 'FRAME' ? n.x >= l && x1 <= r && n.y >= o && y1 <= u : n.x < r && x1 > l && n.y < u && y1 > o) selected.add(n.id);
    }
    paintSelection();
  });
  /** Where a drawn way crosses each link: [link, place]. */
  const crossed = (way) => {
    const graph = current().graph;
    const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const hits = [];
    const bend = document.createElementNS(NS, 'path');
    for (const l of graph?.links ?? []) {
      const [a, b] = [socketPos(`${l.from}|out|${l.out}`), socketPos(`${l.to}|in|${l.in}`)];
      if (!a || !b) continue;
      bend.setAttribute('d', curve(a, b));
      const long = bend.getTotalLength();
      const pts = Array.from({ length: 25 }, (_, i) => bend.getPointAtLength((i / 24) * long));
      find: for (let i = 0; i < 24; i++) for (let k = 1; k < way.length; k++) {
        const [p, q, r, s] = [pts[i], pts[i + 1], way[k - 1], way[k]];
        if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) { hits.push([l, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }]); break find; }
      }
    }
    return hits;
  };
  const along = (w) => `M${w.map((p) => `${p.x},${p.y}`).join('L')}`;
  const cutLinks = (e) => trace(e, along, (way) => {
    const hits = crossed(way).map(([l]) => l);
    if (!hits.length) return;
    const graph = current().graph;
    graph.links = graph.links.filter((l) => !hits.includes(l));
    app.changed('Cut Links', true);
    reshape();
  });
  const rerouteLinks = (e) => trace(e, along, (way) => {
    const graph = current().graph;
    const made = new Map(); // one reroute for all links from the same output
    for (const [l, p] of crossed(way)) {
      const key = `${l.from}|${l.out}`;
      let dot = made.get(key);
      if (!dot) { dot = createNode('REROUTE', p.x - 6, p.y - 6, { type: socketEls.get(`${l.from}|out|${l.out}`)?.dataset.type ?? 'VALUE' }); graph.nodes.push(dot); addLink(graph, l.from, l.out, dot.id, 'Input'); made.set(key, dot); }
      l.from = dot.id;
      l.out = 'Output';
    }
    if (made.size) { app.changed('Add Reroute', true); reshape(); }
  });

  /** Zooms to a factor, keeping what is at p where it is. */
  const zoomTo = (zoom, p) => {
    const before = toWorld(p.x, p.y);
    state.zoom = Math.max(0.2, Math.min(2.5, zoom));
    state.x = p.x - before.x * state.zoom;
    state.y = p.y - before.y * state.zoom;
    applyView();
    drawLinks();
  };
  // Pan and zoom on the background.
  root.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    if (e.target.closest('.node')) return;
    if (e.button === 2 && (e.ctrlKey || e.shiftKey)) { (e.ctrlKey ? cutLinks : rerouteLinks)(e); return; }
    if (e.button === 0 && e.shiftKey && !e.altKey) { boxSelect(e); return; }
    if (e.button === 0 && !e.altKey) { selected.clear(); nodesLayer.querySelectorAll('.node').forEach((n) => n.classList.remove('selected')); }
    const [ox, oy, zoom0] = [state.x, state.y, state.zoom];
    if (flatNav(app, e, { pan: (dx, dy) => { state.x = ox + dx; state.y = oy + dy; applyView(); }, zoom: (dy) => zoomTo(zoom0 * Math.exp(-dy * 0.01), localPos(e)) })) return;
    if (e.button === 0 && (e.target === root || e.target === world)) {
      const start = localPos(e);
      const win = root.ownerDocument.defaultView;
      const move = (m) => { const p = localPos(m); state.x = ox + p.x - start.x; state.y = oy + p.y - start.y; applyView(); };
      const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); };
      win.addEventListener('pointermove', move);
      win.addEventListener('pointerup', up);
    }
  });
  root.addEventListener('pointermove', (e) => { mouse = localPos(e); });
  root.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = flatWheel(app, e);
    if (!w) return;
    if (w.zoom) zoomTo(state.zoom * w.zoom, localPos(e)); else { state.x += w.dx; state.y += w.dy; applyView(); }
  }, { passive: false });
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!current().graph || e.ctrlKey || e.shiftKey) return;
    const p = localPos(e);
    const on = e.target.closest('.node');
    if (!on) { openMenu(addMenu(toWorld(p.x, p.y)), e.clientX, e.clientY); return; }
    if (!selected.has(on.dataset.id)) { selected.clear(); selected.add(on.dataset.id); paintSelection(); }
    openMenu(nodeMenu(), e.clientX, e.clientY);
  });

  const frameAll = () => {
    const graph = current().graph;
    if (!graph?.nodes.length) return;
    const r = root.getBoundingClientRect();
    const [minX, minY, maxX, maxY] = [Math.min(...graph.nodes.map((n) => n.x)), Math.min(...graph.nodes.map((n) => n.y)), Math.max(...graph.nodes.map((n) => n.x + 170)), Math.max(...graph.nodes.map((n) => n.y + 220))];
    state.zoom = Math.max(0.2, Math.min(1.2, Math.min(r.width / (maxX - minX + 80), r.height / (maxY - minY + 80))));
    state.x = (r.width - (maxX - minX) * state.zoom) / 2 - minX * state.zoom;
    state.y = (r.height - (maxY - minY) * state.zoom) / 2 - minY * state.zoom;
    applyView();
    drawLinks();
  };

  let lastGraphKey = '';
  const crumb = h('span', { className: 'group-crumb', dataset: { testid: 'node-crumb' } });
  function syncHeader() { crumb.textContent = groupNodeAtPath() ? `${t('Group', '그룹')}: ${groupNodeAtPath().group.name}` : ''; }
  function update() {
    if (app.widgetActive(root) || linkDrag) return;
    const info = current();
    const key = info.graph ? JSON.stringify(info.graph) : `none:${info.none ?? info.need}`;
    if (key === lastGraphKey) { drawLinks(); return; }
    lastGraphKey = key;
    buildNodes();
    applyView();
  }
  applyView();
  buildNodes();
  return {
    update,
    header(hdr) {
      hdr.append(
        select({ value: state.tree, options: [['SHADER', t('Shader', '셰이더')], ['WORLD', t('World', '월드')], ['LIGHT', t('Light', '조명')], ['LINESTYLE', t('Line Style', '선 스타일')], ['GEOMETRY', t('Geometry', '지오메트리')], ['COMPOSITOR', t('Compositor', '컴포지터')]], testid: 'node-tree', onChange: (v) => { state.tree = v; lastGraphKey = ''; update(); } }),
        menuTitle(t('View', '뷰'), () => [{ label: t('Frame All', '전체 맞춤'), shortcut: 'Home', onClick: frameAll }], 'menu-node-view'),
        menuTitle(t('Node', '노드'), () => (selected.size ? nodeMenu() : [{ icon: 'paste', label: t('Paste', '붙여넣기'), shortcut: 'Ctrl+V', disabled: !copied, onClick: () => pasteNodes() }, { icon: 'tool-box', label: t('Select All', '모두 선택'), shortcut: 'A', onClick: () => selectAll(true) }]), 'menu-node-node'),
        menuTitle(t('Add', '추가'), () => (current().graph ? addMenu(null) : [{ label: t('No node tree', '노드 트리 없음'), disabled: true }]), 'menu-node-add'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Delete selected nodes (X)', '선택 노드 삭제 (X)'), onClick: deleteSelected }, icon('delete', 13)),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Make a group of the selected nodes (Ctrl+G)', '선택한 노드를 그룹으로 (Ctrl+G)'), dataset: { testid: 'node-group' }, onClick: groupSelected }, 'G+'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Ungroup (Alt+G)', '그룹 풀기 (Alt+G)'), dataset: { testid: 'node-ungroup' }, onClick: ungroupSelected }, 'G-'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Enter or leave a group (Tab)', '그룹 안으로 들어가기·나오기 (Tab)'), dataset: { testid: 'node-tab' }, onClick: () => { if (!enterGroup()) exitGroup(); } }, 'Tab'),
        crumb,
      );
      syncHeader();
    },
    onKey(e) {
      const key = e.key.toLowerCase();
      if (key === 'x' || e.key === 'Delete') { deleteSelected(); return true; }
      if (e.key === 'Home') { frameAll(); return true; }
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && key === 'c') { copyNodes(); return true; }
      if (ctrl && key === 'v') { pasteNodes(); return true; }
      if (ctrl && key === 'j') { frameSelected(); return true; }
      if (e.altKey && key === 'p') { leaveFrame(); return true; }
      if (e.shiftKey && key === 'd') { duplicateNodes(); return true; }
      if (e.key === 'F2') { renameNode(); return true; }
      if (!ctrl && !e.altKey && !e.shiftKey) {
        if (key === 'm') { flip('muted', 'Mute Nodes'); return true; }
        if (key === 'h') { flip('collapsed', 'Collapse Nodes'); return true; }
        if (key === 'a') { selectAll(true); return true; }
      }
      if (e.altKey && key === 'a') { selectAll(false); return true; }
      if (key === 'g' && e.ctrlKey) { groupSelected(); return true; }
      if (key === 'g' && e.altKey) { ungroupSelected(); return true; }
      if (e.key === 'Tab') { if (!enterGroup()) exitGroup(); return true; }
      if (key === 'a' && e.shiftKey) {
        if (current().graph) { const r = root.getBoundingClientRect(); openMenu(addMenu(toWorld(mouse.x, mouse.y)), r.left + mouse.x, r.top + mouse.y); }
        return true;
      }
      return false;
    },
    dispose() { root.remove(); },
    api: { duplicateNodes, copyNodes, pasteNodes, frameSelected, leaveFrame, muteSelected: () => flip('muted', 'Mute Nodes'), state, current, addNode, frameAll, selected, redrawLinks: drawLinks, groupSelected, ungroupSelected, enterGroup, exitGroup },
  };
}
