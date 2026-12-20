// Nodes put in trees, with what they show already chosen; what is seen of a tree (viewers, the tree's output); entries of the nodes that keep lists.
import { bool, choice, given, text } from './opprops.js';
import { NODE_TYPES, createNode, nodeSockets, nodesForKind, syncGroupInstances } from './nodes.js';
import { dressReroutes, fits, link } from './treeedit.js';
import { addGroupNode, emptyGroup, groupsFor, setFace } from './treegroups.js';
import { activeNode, isEnd, pick, pickedNodes, setActive, spaceOf } from './treespace.js';

/** A kind of node by our name, Blender's, or the one it is shown with, where a tree takes it; null for none. */
export function nodeTypeOf(name, kind) {
  const list = nodesForKind(kind);
  const same = (bl) => (Array.isArray(bl) ? bl.includes(name) : bl === name);
  return list.find((s) => s.id === name) ?? list.find((s) => same(s.bl)) ?? list.find((s) => s.en === name || s.ko === name) ?? null;
}

// ─────────────── viewers
const everyNode = function* (graph) { for (const n of graph.nodes) { yield n; if (n.type === 'GROUP' && n.group?.graph) yield* everyNode(n.group.graph); } };
/** Makes one viewer of a tree the one that is seen, or none; true when that is a change. */
export function seeThrough(root, node, on = true) {
  let done = false;
  for (const n of everyNode(root)) if ((n.type === 'VIEWER' || n.type === 'CMP_VIEWER') && Boolean(n.values.active) !== (on && n === node)) { if (on && n === node) n.values.active = true; else n.values.active = false; done = true; }
  return done;
}
const viewerType = (kind) => ({ GEOMETRY: 'VIEWER', COMPOSITOR: 'CMP_VIEWER' }[kind] ?? null);
const VIEW_TYPE = { VALUE: 'FLOAT', INT: 'INT', VECTOR: 'FLOAT_VECTOR', COLOR: 'FLOAT_COLOR', BOOLEAN: 'BOOLEAN', ROTATION: 'QUATERNION', MATRIX: 'FLOAT4X4' };
/** The output after the one that is linked already, of those that can go there. */
function nextOutput(graph, node, outputs, isShown) {
  const now = outputs.findIndex((s) => graph.links.some((l) => !l.muted && l.from === node.id && l.out === s.name && isShown(l)));
  return outputs[(now + 1) % outputs.length];
}
/** Links a node to the tree's viewer, made when there is none; again for its next output. */
export function viewNode(space, node) {
  const type = viewerType(space.kind);
  if (!type || !node || node.type === 'FRAME') return false;
  const { graph } = space;
  if (node.type === type) return seeThrough(space.root, node);
  const outs = nodeSockets(node).outputs.filter((s) => !node.hiddenSockets?.out?.includes(s.name) && (space.kind === 'COMPOSITOR' ? ['IMAGE', 'COLOR', 'VALUE', 'VECTOR'].includes(s.type) : s.type === 'GEOMETRY' || VIEW_TYPE[s.type]));
  if (!outs.length) return false;
  const all = graph.nodes.filter((n) => n.type === type);
  let viewer = all.find((n) => graph.links.some((l) => l.from === node.id && l.to === n.id)) ?? all.find((n) => n.values.active) ?? all[0];
  if (!viewer) { viewer = createNode(type, node.x + 320, node.y); graph.nodes.push(viewer); }
  const out = nextOutput(graph, node, outs, (l) => l.to === viewer.id);
  if (space.kind === 'COMPOSITOR') link(graph, node, out.name, viewer, 'Image');
  else if (out.type === 'GEOMETRY') link(graph, node, out.name, viewer, 'Geometry');
  else {
    viewer.values.data_type = VIEW_TYPE[out.type];
    // The value is seen on the geometry it is used with: what goes into the first node after it that takes one.
    const near = geometryFor(graph, node);
    if (near && (!graph.links.some((l) => l.to === viewer.id && l.in === 'Geometry') || near.sure)) link(graph, near.node, near.out, viewer, 'Geometry');
    link(graph, node, out.name, viewer, 'Value');
  }
  seeThrough(space.root, viewer);
  return true;
}
function geometryFor(graph, node) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const own = nodeSockets(node).outputs.find((s) => s.type === 'GEOMETRY');
  if (own) return { node, out: own.name, sure: true };
  const seen = new Set([node.id]);
  const go = [node.id];
  while (go.length) {
    const id = go.shift();
    for (const l of graph.links) {
      if (l.from !== id || l.muted || seen.has(l.to)) continue;
      seen.add(l.to);
      const to = byId.get(l.to);
      if (!to || to.type === 'VIEWER') continue;
      const into = nodeSockets(to).inputs.filter((s) => s.type === 'GEOMETRY').map((s) => graph.links.find((k) => k.to === to.id && k.in === s.name && !k.muted)).find(Boolean);
      if (into && into.from !== node.id) return { node: byId.get(into.from), out: into.out, sure: true };
      go.push(to.id);
    }
  }
  const first = graph.links.find((l) => nodeSockets(byId.get(l.from) ?? {}).outputs?.some((s) => s.name === l.out && s.type === 'GEOMETRY'));
  return first ? { node: byId.get(first.from), out: first.out, sure: false } : null;
}

// ─────────────── the tree's output
const VIEW_SOCKET = '(Viewer)'; // a socket groups get so that something in them can be seen from outside
const END_INPUT = { GEOMETRY: 'Geometry', COMPOSITOR: 'Image', LINESTYLE: 'Color' };
/** Links a node to what the tree gives out, through the groups it is in; again for its next output. */
export function showAsOutput(space, node) {
  const { doc, root, hosts, kind } = space;
  const end = root.nodes.find((n) => NODE_TYPES[n.type]?.output);
  if (!end || !node || isEnd(node) || node === end || node.type === 'FRAME') return false;
  const target = END_INPUT[kind] ?? 'Surface';
  const type = nodeSockets(end).inputs.find((s) => s.name === target)?.type ?? (kind === 'GEOMETRY' ? 'GEOMETRY' : null);
  const outs = nodeSockets(node).outputs.filter((s) => fits(s.type, type, kind));
  if (!outs.length) return false;
  if (!hosts.length) { const out = nextOutput(root, node, outs, (l) => l.to === end.id && l.in === target); return link(root, node, out.name, end, target); }
  let from = node;
  let out = null;
  for (let i = hosts.length - 1; i >= 0; i--) {
    const { group } = hosts[i];
    const exit = group.graph.nodes.find((n) => n.type === 'NG_OUTPUT');
    if (!exit) return false;
    out ??= nextOutput(group.graph, node, outs, (l) => l.to === exit.id && l.in === VIEW_SOCKET).name;
    if (!group.outputs.some((s) => s.name === VIEW_SOCKET)) setFace(group, { inputs: group.inputs, outputs: [...group.outputs, { name: VIEW_SOCKET, type }] });
    link(group.graph, from, out, exit, VIEW_SOCKET);
    syncGroupInstances(doc, group);
    [from, out] = [hosts[i], VIEW_SOCKET];
  }
  link(root, from, out, end, target);
  return true;
}
/** Takes the sockets made for seeing into groups away once nothing outside uses them. */
export function dropViewSockets(space) {
  for (const n of everyNode(space.root)) {
    if (n.type !== 'GROUP' || !n.group?.outputs.some((s) => s.name === VIEW_SOCKET)) continue;
    const used = [...everyNodeWithTree(space.root)].some(([tree, m]) => m.type === 'GROUP' && m.group?.id === n.group.id && tree.links.some((l) => l.from === m.id && l.out === VIEW_SOCKET));
    if (used) continue;
    setFace(n.group, { inputs: n.group.inputs, outputs: n.group.outputs.filter((s) => s.name !== VIEW_SOCKET) });
    const exits = new Set(n.group.graph.nodes.filter((x) => x.type === 'NG_OUTPUT').map((x) => x.id));
    n.group.graph.links = n.group.graph.links.filter((l) => !(exits.has(l.to) && l.in === VIEW_SOCKET));
    syncGroupInstances(space.doc, n.group);
  }
}
const everyNodeWithTree = function* (graph) { for (const n of graph.nodes) { yield [graph, n]; if (n.type === 'GROUP' && n.group?.graph) yield* everyNodeWithTree(n.group.graph); } };

// ─────────────── entries of nodes
const twoDigits = (i) => String(i).padStart(2, '0');
const slotName = (slots, base) => { let name = base; for (let i = 1; slots.some((s) => s.name === name); i++) name = `${base}_${String(i).padStart(3, '0')}`; return name; };
const toLinear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const GLTF = { name: 'glTF Material Output', inputs: [{ name: 'Occlusion', type: 'VALUE', def: 1 }, { name: 'Thickness', type: 'VALUE', def: 0 }, { name: 'Specular', type: 'VALUE', def: 1 }, { name: 'Specular Color', type: 'COLOR', def: [1, 1, 1] }] };

export function registerAddOps({ op, tool, at }) {
  const put = at.put;
  const set = (node, settings) => { for (const s of settings ?? []) { const [k, v] = Array.isArray(s) ? s : [s.name, s.value]; if (!k) continue; let value = v; if (typeof v === 'string') { const raw = v.trim(); const word = /^(['"])(.*)\1$/.exec(raw); value = word ? word[2] : raw === 'True' ? true : raw === 'False' ? false : raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : v; } node.values[k] = value; } };
  const ofType = (type, values) => (s) => (place) => { const n = createNode(type, place.x, place.y, values); s.graph.nodes.push(n); return n; };
  const kinds = (...list) => (ctx) => list.includes(spaceOf(ctx)?.kind);
  const thing = (list, name, fallback) => (name ? list.find((x) => x.id === name || x.name === name) : list.find((x) => x.id === fallback) ?? list[0]) ?? null;

  op('add_node', 'Add Node', '노드 추가', 'add', [given('type'), given('settings', null), given('visible_output'), ...at.props], (s, p, ctx) => {
    if (!p.type) return tool(ctx, 'add', p);
    const spec = nodeTypeOf(p.type, s.kind);
    if (!spec) return false;
    return put(ctx, s, p, (place) => {
      const n = createNode(spec.id, place.x, place.y);
      set(n, p.settings);
      if (p.visible_output) { const rest = nodeSockets(n).outputs.filter((x) => x.name !== p.visible_output).map((x) => x.name); if (rest.length) n.hiddenSockets = { in: [], out: rest }; }
      s.graph.nodes.push(n);
      return n;
    });
  });
  op('add_color', 'Add Color', '색 노드 추가', 'color', [{ name: 'color', en: 'Color', ko: '색', type: 'color', def: [0, 0, 0, 0] }, bool('gamma', 'Gamma Corrected', '감마가 걸린 색'), bool('has_alpha', 'Has Alpha', '알파 있음'), ...at.props], (s, p, ctx) => {
    const rgb = p.color.slice(0, 3).map(Number).map((x) => (p.gamma ? toLinear(x) : x));
    const type = s.kind === 'GEOMETRY' ? 'INPUT_COLOR' : 'RGB';
    return Boolean(nodeTypeOf(type, s.kind)) && put(ctx, s, p, ofType(type, type === 'RGB' ? { color: rgb } : { value: [...rgb, p.has_alpha ? p.color[3] ?? 1 : 1] })(s));
  });
  op('add_image', 'Add Image as Node', '이미지 노드 추가', 'image', [given('name'), given('images', null), given('filepath'), given('files', null), ...at.props], (s, p, ctx) => {
    const names = p.images ?? (p.name ? [p.name] : null);
    if (!names) return tool(ctx, 'image', p);
    const type = { GEOMETRY: 'IMAGE_TEXTURE', COMPOSITOR: 'CMP_IMAGE' }[s.kind] ?? 'TEX_IMAGE';
    const list = names.map((name) => thing(ctx.doc.images, name)).filter(Boolean);
    if (!list.length || !nodeTypeOf(type, s.kind)) return false;
    return put(ctx, s, p, (place) => list.map((image, i) => ofType(type, { [type === 'IMAGE_TEXTURE' ? 'Image' : 'image']: image.id })(s)({ x: place.x, y: place.y + i * 320 })));
  }, { poll: kinds('SHADER', 'WORLD', 'LIGHT', 'LINESTYLE', 'COMPOSITOR', 'GEOMETRY') });
  op('add_mask', 'Add Mask Node', '마스크 노드 추가', 'mask', [given('name'), ...at.props], (s, p, ctx) => { const mask = thing(ctx.doc.masks ?? [], p.name); return Boolean(mask) && put(ctx, s, p, ofType('CMP_MASK', { mask: mask.id })(s)); }, { poll: (ctx) => kinds('COMPOSITOR')(ctx) && ctx.doc.masks?.length > 0 });
  op('add_material', 'Add Material', '재질 노드 추가', 'material', [given('name'), ...at.props], (s, p, ctx) => { const mat = thing(ctx.doc.materials, p.name); return Boolean(mat) && put(ctx, s, p, ofType('INPUT_MATERIAL', { material: mat.id })(s)); }, { poll: (ctx) => kinds('GEOMETRY')(ctx) && ctx.doc.materials.length > 0 });
  op('add_object', 'Add Node Object', '오브젝트 노드 추가', 'object', [given('name'), ...at.props], (s, p, ctx) => { const o = thing(ctx.doc.objects, p.name, ctx.doc.activeId); return Boolean(o) && put(ctx, s, p, ofType('GN_OBJECT_INFO', { Object: o.id })(s)); }, { poll: kinds('GEOMETRY') });
  op('add_collection', 'Add Node Collection', '컬렉션 노드 추가', 'collection', [given('name'), ...at.props], (s, p, ctx) => { const c = thing(ctx.doc.collections, p.name, ctx.doc.activeCollection); return Boolean(c) && put(ctx, s, p, ofType('COLLECTION_INFO', { Collection: c.id })(s)); }, { poll: kinds('GEOMETRY') });
  const IMPORT = { csv: 'IMPORT_CSV', obj: 'IMPORT_OBJ', ply: 'IMPORT_PLY', stl: 'IMPORT_STL', txt: 'IMPORT_TEXT', vdb: 'IMPORT_VDB' };
  op('add_import_node', 'Add Import Node', '가져오기 노드 추가', 'import', [given('directory'), given('files', null), ...at.props], (s, p, ctx) => {
    if (!p.files?.length) return tool(ctx, 'importFile', p);
    const dir = p.directory && !/[\\/]$/.test(p.directory) ? `${p.directory}/` : p.directory ?? '';
    const list = p.files.map((f) => (typeof f === 'string' ? f : f.name)).map((f) => [IMPORT[f.split('.').at(-1).toLowerCase()], dir + f]).filter(([type]) => type);
    return list.length > 0 && put(ctx, s, p, (place) => list.map(([type, path], i) => ofType(type, { Path: path })(s)({ x: place.x, y: place.y + i * 120 })));
  }, { poll: kinds('GEOMETRY') });
  op('gltf_settings_node_operator', 'glTF Material Output', 'glTF 재질 출력', 'export', at.props, (s, p, ctx) => {
    let group = groupsFor(s).find((g) => g.name === GLTF.name);
    if (!group) { group = { ...emptyGroup(ctx.doc, 'SHADER', GLTF.name, { inputs: GLTF.inputs, outputs: [] }), name: GLTF.name }; ctx.doc.nodeGroups = [...(ctx.doc.nodeGroups ?? []), structuredClone(group)]; }
    return put(ctx, s, p, (place) => { const n = addGroupNode(s, group, place); n.width = 240; return n; });
  }, { poll: kinds('SHADER') });

  // seeing
  const meant = (s, ctx) => { const a = activeNode(ctx.doc, s.graph); const on = pickedNodes(ctx.doc, s.graph); return on.includes(a) ? a : on[0] ?? null; };
  op('connect_to_output', 'Connect to Output', '출력에 잇기', 'output', [bool('run_in_geometry_nodes', 'Run in Geometry Nodes Editor', '지오메트리 노드에서도', true)], (s, p, ctx) => { if (s.kind === 'GEOMETRY' && !p.run_in_geometry_nodes) return false; const done = showAsOutput(s, meant(s, ctx)); if (done) dropViewSockets(s); return done; }, { picked: true });
  op('link_viewer', 'Link to Viewer Node', '뷰어 노드에 잇기', 'eye', [], (s, p, ctx) => viewNode(s, meant(s, ctx)), { key: 'Ctrl+Shift+V', picked: true, poll: kinds('GEOMETRY', 'COMPOSITOR') });
  op('select_link_viewer', 'Link Viewer', '고르고 뷰어에 잇기', 'eye', [given('node'), given('location', null, 'vec2')], (s, p, ctx) => {
    const n = p.node ? s.graph.nodes.find((x) => x.id === p.node) : at.under(ctx, s, p.location) ?? meant(s, ctx);
    if (!n) return false;
    pick(ctx.doc, s.graph, [n]); setActive(ctx.doc, n);
    return s.kind === 'GEOMETRY' || s.kind === 'COMPOSITOR' ? viewNode(s, n) : showAsOutput(s, n);
  });
  const isViewer = (n) => n?.type === 'VIEWER' || n?.type === 'CMP_VIEWER';
  op('activate_viewer', 'Activate Viewer Node', '뷰어 노드 켜기', 'eye', [given('node')], (s, p, ctx) => { const n = p.node ? s.graph.nodes.find((x) => x.id === p.node) : pickedNodes(ctx.doc, s.graph).find(isViewer); return isViewer(n) && seeThrough(s.root, n); }, { poll: kinds('GEOMETRY', 'COMPOSITOR') });
  op('deactivate_viewer', 'Deactivate Viewer Node', '뷰어 노드 끄기', 'eye-off', [given('node')], (s, p, ctx) => { const on = p.node ? s.graph.nodes.filter((x) => x.id === p.node) : pickedNodes(ctx.doc, s.graph).filter(isViewer); const list = on.filter((n) => isViewer(n) && n.values.active); for (const n of list) n.values.active = false; return list.length > 0; }, { poll: kinds('GEOMETRY', 'COMPOSITOR') });
  const INDEX = given('viewer_index', 1);
  op('viewer_shortcut_set', 'Fast Preview', '뷰어 단축키 정하기', 'key', [INDEX], (s, p, ctx) => {
    if (p.viewer_index < 1 || p.viewer_index > 9) return false;
    const n = meant(s, ctx);
    if (!n) return false;
    let viewer = isViewer(n) ? n : s.graph.nodes.find((x) => isViewer(x) && s.graph.links.some((l) => l.from === n.id && l.to === x.id));
    if (!viewer) {
      // A viewer that has a key of its own keeps what it shows: this one gets another.
      const was = s.graph.nodes.filter(isViewer); const free = was.find((x) => !x.shortcut);
      if (!free) { const made = createNode(viewerType(s.kind), n.x + 320, n.y); s.graph.nodes.push(made); seeThrough(s.root, made); } else seeThrough(s.root, free);
      if (!viewNode(s, n)) return false;
      viewer = s.graph.nodes.find((x) => isViewer(x) && x.values.active);
    }
    for (const x of everyNode(s.root)) if (x.shortcut === p.viewer_index) delete x.shortcut;
    viewer.shortcut = p.viewer_index;
    seeThrough(s.root, viewer);
    return true;
  }, { key: 'Ctrl+1', picked: true, poll: kinds('GEOMETRY', 'COMPOSITOR') });
  op('viewer_shortcut_get', 'Fast Preview', '단축키의 뷰어 보기', 'eye', [INDEX], (s, p, ctx) => {
    const viewer = s.graph.nodes.find((x) => isViewer(x) && x.shortcut === p.viewer_index);
    if (!viewer) return false;
    const seen = seeThrough(s.root, viewer); const picked = pick(ctx.doc, s.graph, [viewer]); setActive(ctx.doc, viewer);
    return seen || picked;
  }, { key: '1', poll: kinds('GEOMETRY', 'COMPOSITOR') });
  const border = ['xmin', 'ymin', 'xmax', 'ymax'].map((n) => given(n, null, 'number'));
  op('viewer_border', 'Viewer Region', '뷰어 영역', 'tool-box', [...border, given('wait_for_input', true)], (s, p, ctx) => {
    if (p.xmin === null) return tool(ctx, 'viewerBorder', p);
    const box = borderOf(p);
    if (!box) { const had = Boolean(ctx.doc.compositorBorder); ctx.doc.compositorBorder = null; return had; }
    ctx.doc.compositorBorder = box;
    return true;
  }, { key: 'Ctrl+B', poll: kinds('COMPOSITOR') });
  op('clear_viewer_border', 'Clear Viewer Region', '뷰어 영역 지우기', 'close', [], (s, p, ctx) => { const had = Boolean(ctx.doc.compositorBorder); ctx.doc.compositorBorder = null; return had; }, { key: 'Ctrl+Alt+B', poll: kinds('COMPOSITOR') });

  // entries
  const active = (type) => (ctx) => { const s = spaceOf(ctx); return Boolean(s) && activeNode(ctx.doc, s.graph)?.type === type; };
  const FILES = 'CMP_FILE_OUTPUT';
  op('output_file_add_socket', 'Add File Node Socket', '파일 소켓 추가', 'add', [text('file_path', 'File Path', '파일 이름')], (s, p, ctx) => { const { values } = activeNode(ctx.doc, s.graph); values.slots = [...(values.slots ?? []), { name: slotName(values.slots ?? [], p.file_path || 'Image') }]; values.activeSlot = values.slots.length - 1; return true; }, { poll: active(FILES) });
  op('output_file_remove_active_socket', 'Remove File Node Socket', '파일 소켓 제거', 'delete', [], (s, p, ctx) => {
    const n = activeNode(ctx.doc, s.graph); const { values } = n; const i = Math.min(values.activeSlot ?? 0, (values.slots?.length ?? 0) - 1);
    if (i < 0) return false;
    const [gone] = values.slots.splice(i, 1); s.graph.links = s.graph.links.filter((l) => l.to !== n.id || l.in !== gone.name);
    values.activeSlot = Math.max(0, i - 1);
    return true;
  }, { poll: active(FILES) });
  op('output_file_move_active_socket', 'Move File Node Socket', '파일 소켓 이동', 'down', [choice('direction', 'Direction', '방향', 'DOWN', ['UP', 'DOWN'])], (s, p, ctx) => {
    const { values } = activeNode(ctx.doc, s.graph); const i = values.activeSlot ?? 0; const to = i + (p.direction === 'UP' ? -1 : 1);
    if (!values.slots?.[i] || !values.slots[to]) return false;
    [values.slots[i], values.slots[to]] = [values.slots[to], values.slots[i]]; values.activeSlot = to;
    return true;
  }, { poll: active(FILES) });
  const CRYPTO = 'CMP_CRYPTOMATTE_LEGACY';
  op('cryptomatte_layer_add', 'Add Cryptomatte Socket', '크립토매트 소켓 추가', 'add', [], (s, p, ctx) => { const { values } = activeNode(ctx.doc, s.graph); values.layers = (values.layers ?? 3) + 1; return true; }, { poll: active(CRYPTO) });
  op('cryptomatte_layer_remove', 'Remove Cryptomatte Socket', '크립토매트 소켓 제거', 'delete', [], (s, p, ctx) => {
    const n = activeNode(ctx.doc, s.graph); const layers = n.values.layers ?? 3;
    if (layers <= 1) return false;
    n.values.layers = layers - 1; s.graph.links = s.graph.links.filter((l) => l.to !== n.id || l.in !== `Crypto ${twoDigits(layers - 1)}`);
    return true;
  }, { poll: active(CRYPTO) });
  op('shader_script_update', 'Script Node Update', '스크립트 노드 갱신', 'refresh', [given('node')], (s, p, ctx) => {
    const n = p.node ? s.graph.nodes.find((x) => x.id === p.node) : activeNode(ctx.doc, s.graph);
    if (n?.type !== 'SCRIPT_OSL') return false;
    const linked = ctx.doc.texts.find((x) => x.id === n.values.text);
    if (linked) n.values.source = linked.body;
    const { inputs, outputs } = nodeSockets(n); const [ins, outs] = [inputs, outputs].map((list) => new Set(list.map((x) => x.name)));
    s.graph.links = s.graph.links.filter((l) => !(l.to === n.id && !ins.has(l.in)) && !(l.from === n.id && !outs.has(l.out)));
    for (const k of Object.keys(n.values)) if (!ins.has(k) && !['source', 'text'].includes(k)) delete n.values[k];
    dressReroutes(s.graph);
    return true;
  }, { poll: active('SCRIPT_OSL') });
}
/** A box from an operator's numbers as a part of the picture, 0 to 1, y going up; null when it has no size. */
export function borderOf(p) {
  const cut = (x) => Math.max(0, Math.min(1, Number(x)));
  const [x0, x1] = [Math.min(cut(p.xmin), cut(p.xmax)), Math.max(cut(p.xmin), cut(p.xmax))];
  const [y0, y1] = [Math.min(cut(p.ymin), cut(p.ymax)), Math.max(cut(p.ymin), cut(p.ymax))];
  return x1 - x0 > 1e-4 && y1 - y0 > 1e-4 ? { x0, y0, x1, y1 } : null;
}
