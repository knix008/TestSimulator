// Operators that paint: strokes given by their samples, colours picked from what was painted, and the pictures of a mesh: UVs to paint on, textures to
// paint into, and a picture of the view laid back onto the surface.
import { modeOfDoc, modeValue, setBrushValue, setModeValue } from './brushes.js';
import { localView } from './brushview.js';
import { pictureReader } from './imagestroke.js';
import { takeUp, viewFor } from './livework.js';
import { addLink, createNode, defaultShaderGraph } from './nodes.js';
import { activeObject, defaultMaterial, getMaterial, newId, worldMatrix } from './doc.js';
import { generatedPicture } from './imageedit.js';
import { keptPixels } from './lightpixels.js';
import { addSwatch } from './brushops.js';
import { colorsOf } from './paintlayers.js';
import { failWith, surfaceUnder } from './sculptops.js';
import { canvasImage, canvasOf, openStroke, runSamples } from './strokerun.js';
import { packInto } from './uvpack.js';
import { uvIslandsOf } from './uvsel.js';
import { faceNormal, unwrapBox } from './mesh.js';
import { fromLight, toLight } from './paintcolor.js';
import { Matrix4 } from 'three';

const fail = failWith({
  MISS: ['Nothing of the object is under that point', '그 자리에 물체가 없습니다'],
  UVS: ['The mesh has no UVs to paint through: add simple UVs first', '칠할 UV가 없습니다: 먼저 간단한 UV를 추가하세요'],
  CANVAS: ['No image to paint on: add a texture to paint first', '칠할 이미지가 없습니다: 먼저 칠할 텍스처를 추가하세요'],
  NO_VIEW: ['There is no 3D view to take a picture of', '그림으로 담을 3D 뷰가 없습니다'],
  NO_PICTURE: ['There is no such picture', '그런 그림이 없습니다'],
});
const ofMode = (mode) => (ctx) => modeOfDoc(ctx.doc) === mode && activeObject(ctx.doc)?.type === 'MESH';
const meshActive = (ctx) => activeObject(ctx.doc)?.type === 'MESH';

/** A new picture in the document, made of pixels. */
export function addPicture(ctx, name, buffer, more = {}) {
  const [kept, pixels] = keptPixels(ctx, buffer);
  const image = { id: newId('img'), name, ...kept, width: buffer.width, height: buffer.height, ...more };
  ctx.doc.images.push(image);
  if (ctx.images) ctx.images[image.id] = { ...pixels, version: 0 };
  return image;
}

/** UVs without thought: each side of the box the mesh fits in is looked at straight, and the parts are laid side by side. */
export function simpleUVs(mesh) {
  unwrapBox(mesh, 1);
  // Faces that look the same way and lie next to each other stay together; the two sides of a box each get a place of their own.
  mesh.faces.forEach((face, f) => { const n = faceNormal(mesh, face); const a = n.map(Math.abs); const k = a[2] >= a[0] && a[2] >= a[1] ? 2 : a[1] >= a[0] ? 1 : 0; const away = (k * 2 + (n[k] < 0 ? 1 : 0)) * 1000; for (const uv of mesh.uvs[f]) uv[0] += away; });
  packInto(mesh, uvIslandsOf(mesh, mesh.faces.map((_, f) => f)), { x: 0, y: 0, w: 1, h: 1 }, { rotate: false, shape: 'AABB', margin: 0.001, marginMethod: 'FRACTION' });
}

const INPUTS = { BASE_COLOR: 'Base Color', SPECULAR: 'Specular', ROUGHNESS: 'Roughness', METALLIC: 'Metallic' };
export const SLOT_TYPES = [...Object.keys(INPUTS), 'NORMAL', 'BUMP', 'DISPLACEMENT'];

/** A node that gives a colour, joined to the part of a material it is for. */
export function joinSlot(graph, node, type) {
  const bsdf = graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
  const output = graph.nodes.find((n) => n.type === 'OUTPUT_MATERIAL');
  graph.nodes.push(node);
  const from = type === 'DISPLACEMENT' ? output : bsdf;
  if (!from) return;
  Object.assign(node, { x: from.x - (['NORMAL', 'BUMP'].includes(type) ? 490 : 290), y: from.y });
  const input = INPUTS[type];
  const join = (id, socket, to, into) => { graph.links = graph.links.filter((l) => !(l.to === to && l.in === into)); addLink(graph, id, socket, to, into); };
  if (type === 'DISPLACEMENT') join(node.id, 'Color', output.id, 'Displacement');
  else if (input) join(node.id, 'Color', bsdf.id, input);
  else {
    const between = createNode(type === 'NORMAL' ? 'NORMAL_MAP' : 'BUMP', bsdf.x - 200, bsdf.y, {});
    graph.nodes.push(between);
    addLink(graph, node.id, 'Color', between.id, type === 'NORMAL' ? 'Color' : 'Height');
    join(between.id, 'Normal', bsdf.id, 'Normal');
  }
}

/** Lays a picture that was seen through `clip` (a matrix from the world to the picture) onto what is painted, wherever it can be seen from there. */
function layOver(ctx, obj, picture, clip) {
  const { width, height } = picture;
  const view = localView(new Matrix4().fromArray(clip).multiply(worldMatrix(ctx.doc, obj)), width, height);
  const reader = pictureReader(picture);
  const out = [0, 0, 0, 0];
  const run = openStroke(ctx, obj, 'IMAGE', { view, values: { type: 'DRAW', blend: 'MIX', strength: 1, curvePreset: 'CONSTANT', pressureStrength: false, pressureSize: false, adjustStrength: false, hardness: 0, color: [1, 1, 1], texture: '', maskTexture: '', colorJitter: false, colorType: 'COLOR', lockSize: 'VIEW', strokeMethod: 'DOTS', alpha: true, accumulate: false },
    stencil: (x, y) => { if (x < 0 || y < 0 || x >= width || y >= height) return { color: null, k: 0 }; const c = reader.read(x / width, 1 - y / height, out); return { color: [c[0], c[1], c[2]], light: reader.linear, k: c[3] }; } });
  if (!run) fail(ctx, ctx.strokeProblem);
  run.stroke.mode = { ...run.stroke.mode, symmetryX: false, symmetryY: false, symmetryZ: false, radialX: 1, radialY: 1, radialZ: 1, tileX: false, tileY: false, tileZ: false };
  const middle = run.live.box;
  const point = view.onPlane(width / 2, height / 2, [0, 1, 2].map((k) => (middle[k] + middle[k + 3]) / 2));
  run.dab({ x: width / 2, y: height / 2, at: { point, normal: view.toward, triangle: -1, vertex: 0 }, size: Math.hypot(width, height) / 2 + 1 });
  const { painted } = run;
  run.finish();
  return painted;
}

export function registerStrokeOps(register, { int, bool, choice, hidden }) {
  const strokeProps = (more = []) => [hidden('stroke', []), choice('mode', 'Stroke Mode', '스트로크 방식', 'NORMAL', ['NORMAL', 'INVERT', 'SMOOTH', 'ERASE']), bool('pen_flip', 'Pen Flip', '펜 뒤집음', false), ...more];
  const override = bool('override_location', 'Override Location', '마우스 자리로 찾기', false);
  const stroke = (id, en, ko, icon, mode, more) => register({
    id, en, ko, icon, category: 'sculpt', hidden: true, strokes: true, poll: ofMode(mode), props: strokeProps(more),
    exec: (ctx, p) => {
      const obj = activeObject(ctx.doc);
      if (!p.stroke?.length) return 'CANCELLED';
      const run = openStroke(ctx, obj, mode, { invert: (p.mode === 'INVERT') !== Boolean(p.pen_flip), smooth: p.mode === 'SMOOTH', held: ctx.heldMesh?.(obj) ?? null });
      if (!run) fail(ctx, ctx.strokeProblem);
      runSamples(run, p.stroke, { override: mode === 'IMAGE' || p.override_location });
      if (!run.finish()) return 'CANCELLED';
      ctx.keepMesh?.(obj, run.held);
      return undefined;
    },
  });
  stroke('sculpt.brush_stroke', 'Sculpt', '조각하기', 'sculpt', 'SCULPT', [override, bool('ignore_background_click', 'Ignore Background Click', '빈 곳은 무시', false)]);
  stroke('paint.vertex_paint', 'Vertex Paint', '꼭짓점 칠하기', 'vertex-paint', 'VERTEX', [override]);
  stroke('paint.weight_paint', 'Weight Paint', '가중치 칠하기', 'weight', 'WEIGHT', [override]);
  stroke('paint.image_paint', 'Image Paint', '이미지 칠하기', 'texture', 'IMAGE');

  register({
    id: 'paint.sample_color', en: 'Sample Color', ko: '색 집기', icon: 'eyedropper', category: 'sculpt', undo: false, picks: true, key: 'Shift+X',
    poll: (ctx) => ['VERTEX', 'IMAGE'].includes(modeOfDoc(ctx.doc)) || Boolean(ctx.pictureAt),
    props: [hidden('location', [0, 0]), bool('merged', 'Sample Merged', '보이는 색 집기', false), bool('palette', 'Add to Palette', '팔레트에 추가', false)],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const mode = modeOfDoc(doc) === 'VERTEX' ? 'VERTEX' : 'IMAGE';
      let color = p.merged ? ctx.screenColor?.(p.location) ?? null : ctx.pictureAt?.(p.location) ?? null;
      if (!color) {
        const obj = activeObject(doc);
        if (obj?.type !== 'MESH') fail(ctx, 'MISS');
        const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
        const hit = surfaceUnder(live, viewFor(ctx, obj), p.location);
        if (!hit) fail(ctx, 'MISS');
        color = mode === 'VERTEX' ? colorAt(live, hit) : textureColorAt(ctx, obj, live, hit);
      }
      color = color.slice(0, 3);
      if (p.palette) addSwatch(doc, mode, color);
      else setBrushValue(doc, mode, 'color', color);
    },
  });

  register({
    id: 'paint.add_simple_uvs', en: 'Add Simple UVs', ko: '간단한 UV 추가', icon: 'ed-uv', category: 'sculpt', poll: meshActive, props: [],
    exec: (ctx) => { const { data } = activeObject(ctx.doc); if (!data.faces.length) return 'CANCELLED'; simpleUVs(data); return undefined; },
  });

  register({
    id: 'paint.add_texture_paint_slot', en: 'Add Paint Slot', ko: '칠할 슬롯 추가', icon: 'texture', category: 'sculpt', poll: meshActive,
    props: [choice('type', 'Material Layer Type', '재질의 어느 부분', 'BASE_COLOR', SLOT_TYPES), choice('slot_type', 'Slot Type', '칠할 것', 'IMAGE', ['IMAGE', 'COLOR_ATTRIBUTE']), { name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'Untitled' },
      { name: 'color', en: 'Color', ko: '색', type: 'color', def: [0, 0, 0, 1], alpha: true }, { ...int('width', 'Width', '폭', 1024, 1, 16384), when: (p) => p.slot_type !== 'COLOR_ATTRIBUTE' }, { ...int('height', 'Height', '높이', 1024, 1, 16384), when: (p) => p.slot_type !== 'COLOR_ATTRIBUTE' },
      { ...bool('alpha', 'Alpha', '알파', true), when: (p) => p.slot_type !== 'COLOR_ATTRIBUTE' }, { ...choice('generated_type', 'Generated Type', '채울 무늬', 'BLANK', ['BLANK', 'UV_GRID', 'COLOR_GRID']), when: (p) => p.slot_type !== 'COLOR_ATTRIBUTE' },
      { ...bool('float', '32-bit Float', '32비트 부동소수점', false), when: (p) => p.slot_type !== 'COLOR_ATTRIBUTE' }, { ...choice('domain', 'Domain', '도메인', 'POINT', ['POINT', 'CORNER']), when: (p) => p.slot_type === 'COLOR_ATTRIBUTE' }, { ...choice('data_type', 'Data Type', '데이터 종류', 'FLOAT_COLOR', ['FLOAT_COLOR', 'BYTE_COLOR']), when: (p) => p.slot_type === 'COLOR_ATTRIBUTE' }],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const obj = activeObject(doc);
      const { data } = obj;
      const at = Math.max(0, Math.min(obj.materials.length - 1, ctx.activeSlot ?? 0));
      let mat = getMaterial(doc, obj.materials[at]) ?? getMaterial(doc, obj.materials.find(Boolean));
      if (!mat) {
        mat = defaultMaterial(`Material.${String(doc.materials.length).padStart(3, '0')}`);
        doc.materials.push(mat);
        if (obj.materials.length) obj.materials[at] = mat.id; else obj.materials.push(mat.id);
      }
      mat.useNodes = true;
      mat.nodes ??= defaultShaderGraph(mat);
      if (p.slot_type === 'COLOR_ATTRIBUTE') {
        const taken = new Set([...Object.keys(data.attributes ?? {}), ...(data.colors ? [data.colorName ?? 'Color'] : [])]);
        let name = p.name || 'Color';
        for (let k = 1; taken.has(name); k++) name = `${p.name || 'Color'}.${String(k).padStart(3, '0')}`;
        const corner = p.domain === 'CORNER';
        (data.attributes ??= {})[name] = { domain: corner ? 'CORNER' : 'POINT', type: p.data_type, values: Array.from({ length: corner ? data.faces.reduce((n, f) => n + f.length, 0) : data.verts.length }, () => [...p.color]) };
        data.activeColor = name;
        joinSlot(mat.nodes, createNode('ATTRIBUTE', 0, 0, { attribute_type: 'GEOMETRY', attribute_name: name }), p.type);
        return undefined;
      }
      if (!data.uvs?.some(Boolean)) simpleUVs(data);
      // In floating point the picture holds the colour itself, whatever it is for.
      const blank = [...p.color.slice(0, 3).map(p.float || p.type === 'BASE_COLOR' ? fromLight : (x) => x), p.alpha ? p.color[3] ?? 1 : 1];
      const buffer = generatedPicture(p.generated_type, p.width, p.height, blank, p.float);
      const image = addPicture(ctx, p.name || 'Untitled', buffer);
      joinSlot(mat.nodes, createNode('TEX_IMAGE', 0, 0, p.type === 'BASE_COLOR' ? { image: image.id } : { image: image.id, colorspace: 'Non-Color' }), p.type);
      mat.paintImage = image.id;
      return undefined;
    },
  });

  register({
    id: 'paint.grab_clone', en: 'Grab Clone', ko: '복제할 그림 옮기기', icon: 'clone', category: 'sculpt', hidden: true, grabs: true,
    poll: (ctx) => Boolean(modeValue(ctx.doc, 'IMAGE', 'cloneImage')), props: [{ name: 'delta', en: 'Delta', ko: '이동', type: 'vec2', def: [0, 0], min: -1, max: 1, step: 0.01 }],
    exec: (ctx, p) => { if (!p.delta[0] && !p.delta[1]) return 'CANCELLED'; const was = modeValue(ctx.doc, 'IMAGE', 'cloneOffset'); setModeValue(ctx.doc, 'IMAGE', 'cloneOffset', [was[0] + p.delta[0], was[1] + p.delta[1]]); return undefined; },
  });

  register({
    id: 'paint.image_from_view', en: 'Image from View', ko: '보기를 이미지로', icon: 'camera', category: 'sculpt', poll: (ctx) => Boolean(ctx.grabView), props: [hidden('filepath', '', 'string')],
    exec: (ctx, p) => {
      const [width, height] = modeValue(ctx.doc, 'IMAGE', 'grabSize').map((x) => Math.max(1, Math.min(8192, Math.round(x))));
      const taken = ctx.grabView?.(width, height);
      if (!taken) fail(ctx, 'NO_VIEW');
      const name = String(p.filepath || `${ctx.doc.name ?? 'Scene'} View`).split(/[\\/]/).at(-1).replace(/\.[a-z]+$/i, '');
      const image = addPicture(ctx, name, { width: taken.width, height: taken.height, rgba: taken.rgba }, { seenFrom: [...taken.clip] });
      ctx.newImage = image.id;
    },
  });

  register({
    id: 'paint.project_image', en: 'Project Image', ko: '그림을 표면에 입히기', icon: 'image', category: 'sculpt', poll: (ctx) => meshActive(ctx) && ctx.doc.images.length > 0,
    props: [{ name: 'image', en: 'Image', ko: '이미지', type: 'image', def: '' }],
    exec: (ctx, p) => {
      const obj = activeObject(ctx.doc);
      const image = ctx.doc.images.find((i) => i.id === p.image || i.name === p.image) ?? (p.image ? null : [...ctx.doc.images].reverse().find((i) => i.seenFrom));
      const entry = image && ctx.images?.[image.id];
      if (!entry?.rgba) fail(ctx, 'NO_PICTURE');
      if (!obj.data.uvs?.some(Boolean)) fail(ctx, 'UVS');
      if (!canvasImage(ctx.doc, obj)) fail(ctx, 'CANVAS');
      // A picture not taken from a view is laid on as it would fill the one there is.
      let clip = image.seenFrom;
      if (!clip) { const view = viewFor(ctx, obj); clip = new Matrix4().copy(view.clip).multiply(worldMatrix(ctx.doc, obj).clone().invert()).toArray(); }
      return layOver(ctx, obj, { width: entry.width, height: entry.height, rgba: entry.rgba, data: entry.data }, clip) ? undefined : 'CANCELLED';
    },
  });
}

/** The colour painted at a place of the surface, between the corners of its triangle. */
function colorAt(live, hit) {
  const layer = colorsOf(live.mesh, false);
  if (!layer) return [1, 1, 1];
  const shares = mixAt(live, hit);
  const out = [0, 0, 0];
  let at = null;
  if (layer.corners) { const face = live.face[hit.triangle]; let start = 0; for (let f = 0; f < face; f++) start += live.mesh.faces[f].length; at = (v) => start + live.mesh.faces[face].indexOf(v); }
  shares.forEach((w, k) => { const v = live.tri[hit.triangle * 3 + k]; const c = layer.values[at ? at(v) : v]; for (let i = 0; i < 3; i++) out[i] += c[i] * w; });
  return out;
}

function textureColorAt(ctx, obj, live, hit) {
  const canvas = canvasOf(ctx, canvasImage(ctx.doc, obj, live.mat?.[hit.triangle] ?? 0));
  if (!canvas || !live.uv) fail(ctx, canvas ? 'UVS' : 'CANVAS');
  const shares = mixAt(live, hit);
  const o = hit.triangle * 6;
  const u = shares.reduce((s, w, k) => s + live.uv[o + k * 2] * w, 0);
  const v = shares.reduce((s, w, k) => s + live.uv[o + k * 2 + 1] * w, 0);
  const reader = pictureReader(canvas.entry);
  const found = reader.read(u, v, [0, 0, 0, 0]);
  return reader.linear ? found : found.map(toLight);
}

function mixAt({ tri, pos }, { triangle, point }) {
  const [a, b, c] = [0, 1, 2].map((k) => { const v = tri[triangle * 3 + k] * 3; return [pos[v], pos[v + 1], pos[v + 2]]; });
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const [e, f, g] = [sub(b, a), sub(c, a), sub(point, a)];
  const [ee, ef, ff, ge, gf] = [dot(e, e), dot(e, f), dot(f, f), dot(g, e), dot(g, f)];
  const det = ee * ff - ef * ef || 1e-30;
  const [v, w] = [(ff * ge - ef * gf) / det, (ee * gf - ef * ge) / det];
  return [1 - v - w, v, w];
}
