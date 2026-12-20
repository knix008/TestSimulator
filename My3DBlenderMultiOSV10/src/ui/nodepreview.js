// Small pictures of what nodes give: surfaces and colours rendered on a plane or a ball, compositor pictures from the last render.
import { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial } from '../core/doc.js';
import { NODE_TYPES, addLink, createNode, evalCompositor, nodeSockets, syncGroupInstances } from '../core/nodes.js';
import { buildRenderScene, renderImage, toDisplay } from '../core/pathtracer.js';
import { uvSphereMesh } from '../core/mesh.js';
import { showAsOutput } from '../core/treeadd.js';
import { walkPath } from '../core/treespace.js';
import { heldClipFrame } from './clipframes.js';

const SIZE = 128;
const kept = new Map(); // what a picture was made of → { width, height, rgba }
const keep = (key, picture) => { kept.set(key, picture); if (kept.size > 240) kept.delete(kept.keys().next().value); return picture; };

const squareMesh = () => ({ verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], edges: [], faces: [[0, 1, 2, 3]], uvs: [[[0, 0], [1, 0], [1, 1], [0, 1]]] });
/** Everything a node is fed by, itself too, as text: another text is another picture. */
function madeOf(graph, node) {
  const seen = new Set([node.id]);
  const go = [node.id];
  while (go.length) { const id = go.pop(); for (const l of graph.links) if (l.to === id && !seen.has(l.from)) { seen.add(l.from); go.push(l.from); } }
  const plain = ({ x, y, width, frame, label, color, useColor, preview, collapsed, hideOptions, hiddenSockets, ...rest }) => rest;
  return JSON.stringify([graph.nodes.filter((n) => seen.has(n.id)).map(plain), graph.links.filter((l) => seen.has(l.to))]);
}

/** What a node of a surface, world or lamp tree looks like: the first output that is shown, flat for colours and numbers, on a ball for shaders. */
function surfacePicture(doc, images, { kind, root, path }, node) {
  const shown = nodeSockets(node).outputs.filter((s) => !node.hiddenSockets?.out?.includes(s.name));
  const out = shown[0];
  if (!out) return null;
  const tree = structuredClone(root);
  const inside = walkPath(tree, path);
  const twin = inside.graph.nodes.find((n) => n.id === node.id);
  let end = tree.nodes.find((n) => NODE_TYPES[n.type]?.output);
  if (!twin) return null;
  if (!end || end.type !== 'OUTPUT_MATERIAL') { if (end) tree.nodes = tree.nodes.filter((n) => n !== end); end = createNode('OUTPUT_MATERIAL', 0, 0); tree.nodes.push(end); }
  tree.links = tree.links.filter((l) => l.to !== end.id);
  tree.kind = 'SHADER';
  const set = createDocument();
  Object.assign(set, { images: doc.images, texts: doc.texts ?? [], textures: doc.textures ?? [], nodeGroups: [], frame: doc.frame });
  if (!showAsOutput({ doc: set, kind: 'SHADER', root: tree, graph: inside.graph, hosts: inside.nodes, path }, twin)) return null;
  const ball = out.type === 'SHADER' && kind !== 'WORLD';
  const size = ball ? 80 : SIZE;
  const material = { ...defaultMaterial('Preview'), id: 'preview', useNodes: true, nodes: tree };
  set.materials = [material];
  set.world = { ...set.world, useNodes: false, color: ball ? [0.5, 0.52, 0.57] : [0, 0, 0], strength: 1 };
  set.render = { ...set.render, samples: ball ? 5 : 1, bounces: ball ? 2 : 0, width: size, height: size, percent: 100, seed: 3, denoise: false };
  addObject(set, { type: 'MESH', name: 'Shape', data: ball ? { ...uvSphereMesh(32, 16, 1), smooth: true } : squareMesh(), materials: ['preview'] });
  if (ball) addObject(set, { type: 'LIGHT', name: 'L', location: [3, -3, 5], data: { ...defaultLight('POINT'), energy: 400 } });
  const camera = addObject(set, ball
    ? { type: 'CAMERA', name: 'C', location: [0, -4.4, 2.4], rotation: [61, 0, 0], data: { ...defaultCamera(), lens: 50 } }
    : { type: 'CAMERA', name: 'C', location: [0, 0, 3], rotation: [0, 0, 0], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 2 } });
  set.activeCamera = camera.id;
  const image = renderImage(buildRenderScene(set, { images }), { samples: set.render.samples });
  return { width: size, height: size, rgba: toDisplay(image, { viewTransform: 'STANDARD' }) };
}
export function shaderPreview(doc, images, space, node) {
  const key = `${space.kind} ${space.hosts.map((host, i) => madeOf(i ? space.hosts[i - 1].group.graph : space.root, host)).join()} ${madeOf(space.graph, node)} ${(node.hiddenSockets?.out ?? []).join()} ${Object.values(images).map((e) => e.version ?? '').join()}`;
  return kept.get(key) ?? keep(key, surfacePicture(doc, images, space, node));
}

const smaller = (image, look) => {
  const k = Math.max(1, Math.max(image.width, image.height) / 160);
  const [w, h] = [Math.max(1, Math.round(image.width / k)), Math.max(1, Math.round(image.height / k))];
  const data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (Math.min(image.height - 1, Math.floor((y + 0.5) * image.height / h)) * image.width + Math.min(image.width - 1, Math.floor((x + 0.5) * image.width / w))) * 4;
    for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = image.data[o + c];
  }
  return { width: w, height: h, rgba: toDisplay({ width: w, height: h, data, linear: true }, look) };
};
/** Pictures of several nodes of a compositor tree at once, by node id: each as one more file the tree would write. */
export function compositorPreviews(doc, images, space, nodes, raw, look) {
  const { width, height } = doc.render;
  const k = (doc.render.percent ?? 100) / 100;
  const blank = () => { const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))]; return { width: w, height: h, data: new Float32Array(w * h * 4), linear: true }; };
  const tree = structuredClone(space.root);
  const inside = walkPath(tree, space.path);
  inside.graph.nodes = inside.graph.nodes.filter((n) => !['CMP_FILE_OUTPUT', 'CMP_VIEWER'].includes(n.type));
  const slots = [];
  const files = createNode('CMP_FILE_OUTPUT', 0, 0);
  for (const node of nodes) {
    const { inputs, outputs } = nodeSockets(node);
    const out = outputs.filter((s) => !node.hiddenSockets?.out?.includes(s.name) && ['IMAGE', 'COLOR', 'VALUE', 'VECTOR'].includes(s.type))[0];
    let from = out ? { from: node.id, out: out.name } : null;
    if (!from) { const l = space.graph.links.find((x) => x.to === node.id && !x.muted && x.in === inputs.find((s) => s.type === 'IMAGE' || s.type === 'COLOR')?.name); if (l) from = { from: l.from, out: l.out }; }
    if (from && inside.graph.nodes.some((n) => n.id === from.from)) { slots.push({ name: node.id }); addLink(inside.graph, from.from, from.out, files.id, node.id); }
  }
  files.values.slots = slots;
  inside.graph.nodes.push(files);
  for (const host of [...inside.nodes].reverse()) syncGroupInstances({ ...doc, compositor: tree, nodeGroups: [], materials: [], worlds: [], objects: [], scenes: [] }, host.group);
  const sinks = { files: [], viewer: null };
  evalCompositor(tree, raw?.image ?? blank(), raw?.passes ?? {}, { doc, images, clipFrame: heldClipFrame, sinks });
  const own = sinks.files.find((f) => f.node.id === files.id);
  return new Map((own?.slots ?? []).map((s) => [s.name, smaller(s.image, look)]));
}

/** Draws a picture into a canvas of its own shape. */
export function paintPreview(canvas, picture) {
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
}
