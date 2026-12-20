// Pictures as planes: a rectangle of the picture's shape with a material that shows it, turned to the camera or along an axis, and as large as
// asked for; and empties that show a picture made into such planes.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { addObject, defaultMaterial, getObject, newId, removeObject, rotationFromQuat, rotationQuat, worldMatrix } from './doc.js';
import { lensOf } from './lens.js';
import { createMesh } from './mesh.js';
import { addLink, createNode } from './nodes.js';
import { bool, choice, given, num } from './opprops.js';
import { isRunning } from './imageops.js';
import { renewConstraint } from './constraints.js';
import { addGroupNode, emptyGroup } from './treegroups.js';

const AXES = ['+X', '+Y', '+Z', '-X', '-Y', '-Z'];
const TURNS = { '+X': [90, 0, 90], '-X': [90, 0, -90], '+Y': [90, 0, 180], '-Y': [90, 0, 0], '+Z': [0, 0, 0], '-Z': [0, 180, 0] };
const DEG = Math.PI / 180;
const SHADELESS = 'IAP_SHADELESS';

// ─────────────── the material

/** A group that shows a colour as it is to the camera and through glass, and lets it take light for everything else. */
function shadelessGroup(doc) {
  const held = (doc.nodeGroups ??= []).find((g) => g.name === SHADELESS);
  if (held) return held;
  const group = { ...emptyGroup(doc, 'SHADER', SHADELESS, { inputs: [{ name: 'Color', type: 'COLOR', def: [0.8, 0.8, 0.8] }], outputs: [{ name: 'Shader', type: 'SHADER' }] }), name: SHADELESS };
  const { graph } = group;
  const [from, to] = graph.nodes;
  Object.assign(from, { x: -600, y: 240 });
  Object.assign(to, { x: 0, y: 0 });
  const add = (type, x, y, values) => { const n = createNode(type, x, y, values); graph.nodes.push(n); return n; };
  const math = (operation, x, y, values = {}) => add('MATH', x, y, { operation, ...values });
  const path = add('LIGHT_PATH', -1200, -30);
  // 1 − (depth − depth within glass), or a mirror seen at once, or a shadow.
  const outside = math('SUBTRACT', -800, -30);
  const direct = math('SUBTRACT', -600, -30, { A: 1 });
  const second = math('SUBTRACT', -1000, -390, { A: 2 });
  const mirror = math('MULTIPLY', -800, -300);
  const shade = math('MAXIMUM', -600, -210);
  const share = math('MAXIMUM', -400, -120);
  const diffuse = add('BSDF_DIFFUSE', -400, 60);
  const glow = add('EMISSION', -400, 240, { Strength: 1 });
  const mix = add('MIX_SHADER', -200, 0);
  for (const [a, out, b, input] of [
    [path, 'Ray Depth', outside, 'A'], [path, 'Transmission Depth', outside, 'B'], [outside, 'Value', direct, 'B'], [path, 'Ray Depth', second, 'B'], [second, 'Value', mirror, 'A'], [path, 'Is Glossy Ray', mirror, 'B'],
    [mirror, 'Value', shade, 'A'], [path, 'Is Shadow Ray', shade, 'B'], [shade, 'Value', share, 'A'], [direct, 'Value', share, 'B'], [from, 'Color', diffuse, 'Color'], [from, 'Color', glow, 'Color'],
    [share, 'Value', mix, 'Fac'], [diffuse, 'BSDF', mix, 'Shader 1'], [glow, 'Emission', mix, 'Shader 2'], [mix, 'Shader', to, 'Shader'],
  ]) addLink(graph, a.id, out, b.id, input);
  doc.nodeGroups.push(group);
  return group;
}

/** The material for a picture; one of the same name is made anew when that is wanted. */
function pictureMaterial(doc, image, p) {
  const name = image.name.replace(/\.[^.]+$/, '');
  let mat = p.overwrite_material ? doc.materials.find((m) => m.name === name) : null;
  if (!mat) {
    const taken = new Set(doc.materials.map((m) => m.name));
    let free = name;
    for (let i = 1; taken.has(free); i++) free = `${name}.${String(i).padStart(3, '0')}`;
    mat = defaultMaterial(free);
    doc.materials.push(mat);
  }
  const graph = { kind: 'SHADER', nodes: [], links: [] };
  const add = (type, x, y, values) => { const n = createNode(type, x, y, values); graph.nodes.push(n); return n; };
  const see = p.use_transparency;
  const shadeless = p.shader === 'SHADELESS';
  const out = add('OUTPUT_MATERIAL', 200, 0);
  const tex = add('TEX_IMAGE', shadeless && see ? -600 : -400, 0, { image: image.id, interpolation: p.interpolation, extension: p.extension });
  if (shadeless) {
    const core = addGroupNode({ graph }, shadelessGroup(doc), { x: see ? -300 : -150, y: 0 });
    addLink(graph, tex.id, 'Color', core.id, 'Color');
    if (see) {
      const clear = add('TRANSPARENT', -300, -140);
      const mix = add('MIX_SHADER', 0, 0);
      addLink(graph, tex.id, 'Alpha', mix.id, 'Fac');
      addLink(graph, clear.id, 'BSDF', mix.id, 'Shader 1');
      addLink(graph, core.id, 'Shader', mix.id, 'Shader 2');
      addLink(graph, mix.id, 'Shader', out.id, 'Surface');
    } else addLink(graph, core.id, 'Shader', out.id, 'Surface');
  } else {
    const glows = p.shader === 'EMISSION';
    const core = add('BSDF_PRINCIPLED', -100, 0, glows ? { 'Base Color': [0, 0, 0], Specular: 0, 'Emission Strength': p.emit_strength } : {});
    addLink(graph, tex.id, 'Color', core.id, glows ? 'Emission' : 'Base Color');
    if (see) addLink(graph, tex.id, 'Alpha', core.id, 'Alpha');
    addLink(graph, core.id, 'BSDF', out.id, 'Surface');
  }
  // What the picture looks like where it is drawn plainly.
  Object.assign(mat, { useNodes: true, nodes: graph, renderMethod: p.render_method, backfaceCulling: p.use_backface_culling, showBack: p.show_transparent_back });
  image.alphaMode = see ? (p.alpha_mode === 'NONE' ? 'NONE' : 'STRAIGHT') : 'NONE';
  if (isRunning(image)) (image.user ??= {}).autoRefresh = p.use_auto_refresh;
  return mat;
}

// ─────────────── the plane

function rectangle(width, height, offset = [-0.5, -0.5]) {
  const mesh = createMesh();
  const [x0, y0] = [offset[0] * width, offset[1] * height];
  mesh.verts = [[x0, y0, 0], [x0 + width, y0, 0], [x0, y0 + height, 0], [x0 + width, y0 + height, 0]];
  mesh.faces = [[0, 1, 3, 2]];
  mesh.uvs = [[[0, 0], [1, 0], [1, 1], [0, 1]]];
  return mesh;
}
const sizeOf = (ctx, image) => { const e = ctx.images?.[image.id]; return [image.width ?? e?.width ?? 1, image.height ?? e?.height ?? 1]; };
const MATERIAL_PROPS = [
  choice('shader', 'Shader', '셰이더', 'PRINCIPLED', ['PRINCIPLED', 'SHADELESS', 'EMISSION']), { ...num('emit_strength', 'Strength', '세기', 1, 0, 1e6, 0.1), when: (p) => p.shader === 'EMISSION' },
  bool('use_transparency', 'Use Alpha', '알파 쓰기', true), choice('render_method', 'Render Method', '렌더 방식', 'DITHERED', ['DITHERED', 'BLENDED']), bool('use_backface_culling', 'Backface Culling', '뒷면 숨기기'),
  { ...bool('show_transparent_back', 'Show Backside', '투명한 뒷면 보이기', true), when: (p) => p.render_method === 'BLENDED' }, bool('overwrite_material', 'Overwrite Material', '같은 이름의 재질 바꾸기', true),
];
const TEXTURE_PROPS = [choice('interpolation', 'Interpolation', '보간', 'Linear', ['Linear', 'Closest', 'Cubic', 'Smart']), choice('extension', 'Extension', '바깥 처리', 'CLIP', ['CLIP', 'EXTEND', 'REPEAT']), choice('alpha_mode', 'Alpha Mode', '알파 방식', 'STRAIGHT', ['STRAIGHT', 'PREMUL', 'CHANNEL_PACKED', 'NONE']), bool('use_auto_refresh', 'Auto Refresh', '자동 갱신', true)];

/** Which way a plane is turned, in degrees, and what keeps it so: { rotation, constraint }. */
function facing(doc, camera, p) {
  const m = camera ? worldMatrix(doc, camera) : null;
  const back = m ? new Vector3().setFromMatrixColumn(m, 2).normalize() : new Vector3(0, 0, 1);
  const follows = p.align_axis === 'CAM' || p.align_axis === 'CAM_AX';
  const long = back.toArray().map(Math.abs);
  const k = long.indexOf(Math.max(...long));
  const axis = follows ? `${back.getComponent(k) < 0 ? '-' : '+'}${'XYZ'[k]}` : p.align_axis;
  if (p.align_track && camera) return { rotation: TURNS[axis], constraint: p.align_axis === 'CAM' ? { type: 'COPY_ROTATION' } : { type: 'LOCKED_TRACK', axis: 'Z', lock: 'Y' } };
  if (p.align_axis === 'CAM' && m) return { rotation: rotationFromQuat(new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(m)), 'XYZ') };
  return { rotation: TURNS[axis] };
}

/** How large a plane is; `at`: where it will stand, for one that fills the camera's picture there. */
function planeSize(ctx, image, p, camera, at) {
  const [w, h] = sizeOf(ctx, image);
  const { render } = ctx.doc;
  if (p.size_mode === 'DPI') return [w, h].map((x) => ((x / p.factor) * 0.0254) / (ctx.doc.unitScale ?? 1));
  if (p.size_mode === 'DPBU') return [w / p.factor, h / p.factor];
  if (p.size_mode === 'CAMERA' && camera) {
    const m = worldMatrix(ctx.doc, camera);
    const away = Math.abs(new Vector3(...at).applyMatrix4(m.clone().invert()).z);
    const { half } = lensOf(camera.data, render.width, render.height);
    const wide = 2 * half * (camera.data.kind === 'ORTHO' ? 1 : away);
    const high = (wide * render.height) / render.width;
    const k = (p.fill_mode === 'FIT' ? Math.min : Math.max)(wide / w, high / h);
    return [w * k, h * k];
  }
  return [(p.height * w) / h, p.height];
}

const round = (list) => list.map((x) => Math.round(x * 1e9) / 1e9);
/** Makes a plane for each picture: the new objects. */
export function addPicturePlanes(ctx, images, p) {
  const { doc } = ctx;
  const camera = doc.activeCamera ? getObject(doc, doc.activeCamera) : null;
  const { rotation, constraint } = p.rotation ? { rotation: p.rotation } : facing(doc, camera, p);
  const turn = new Matrix4().makeRotationFromQuaternion(rotationQuat(rotation, 'XYZ'));
  const start = p.location ?? [...doc.cursor];
  const made = [];
  const along = new Vector3();
  let before = null;
  for (const image of images) {
    let at = [...start];
    if (p.size_mode === 'CAMERA' && p.align_axis === 'CAM' && camera) {
      // On the line that goes through the middle of the camera's picture.
      const m = worldMatrix(doc, camera);
      const inside = new Vector3(...at).applyMatrix4(m.clone().invert());
      at = new Vector3(inside.x, 0, inside.z).applyMatrix4(m).toArray();
    }
    const size = planeSize(ctx, image, p, camera, at);
    const material = pictureMaterial(doc, image, p);
    const k = 'XYZ'.indexOf(p.offset_axis[1]);
    if (before && p.offset) along.setComponent(k, along.getComponent(k) + (p.offset_axis[0] === '-' ? -1 : 1) * (((before[k] ?? 0) + (size[k] ?? 0)) / 2 + p.offset_amount));
    before = size;
    const obj = addObject(doc, { type: 'MESH', name: material.name, data: rectangle(...size), materials: [material.id], rotation: round(rotation), location: round(along.clone().applyMatrix4(turn).add(new Vector3(...at)).toArray()) });
    if (constraint) obj.constraints.push(renewConstraint({ target: camera.id, influence: 1, enabled: true, ...constraint }));
    made.push(obj);
  }
  doc.selected = made.map((o) => o.id);
  doc.activeId = made.at(-1)?.id ?? doc.activeId;
  return made;
}

const pictureEmpties = (doc) => doc.objects.filter((o) => doc.selected.includes(o.id) && o.type === 'EMPTY' && o.data?.display === 'IMAGE' && doc.images.some((i) => i.id === o.data.image));

export function registerPlaneOps(register) {
  const inObject = (ctx) => ctx.doc.mode === 'OBJECT';
  register({
    id: 'image.import_as_mesh_planes', en: 'Images as Planes', ko: '이미지를 평면으로', icon: 'planes', category: 'add', poll: inObject,
    props: [
      given('images', null, 'list'), given('files', null, 'list'), given('location', null, 'vec'), given('rotation', null, 'vec'),
      { ...choice('size_mode', 'Size Mode', '크기 정하기', 'ABSOLUTE', ['ABSOLUTE', 'CAMERA', 'DPI', 'DPBU']), names: { ABSOLUTE: ['By Height', '높이로'], CAMERA: ['By Camera View', '카메라 화면에 맞춰'], DPI: ['Dots per Inch', '인치당 점'], DPBU: ['Dots per Unit', '단위당 점'] } }, { ...choice('fill_mode', 'Scale', '채우기', 'FILL', ['FILL', 'FIT']), when: (p) => p.size_mode === 'CAMERA' },
      { ...num('height', 'Height', '높이', 1, 0.001, 1e6, 0.1), when: (p) => p.size_mode === 'ABSOLUTE' }, { ...num('factor', 'Pixels per Unit', '단위당 픽셀', 600, 1, 1e6, 10), when: (p) => p.size_mode === 'DPI' || p.size_mode === 'DPBU' },
      choice('align_axis', 'Align to', '방향', 'CAM_AX', [...AXES, 'CAM', 'CAM_AX']), bool('align_track', 'Track Camera', '카메라 따라보기'),
      bool('offset', 'Offset Planes', '나란히 놓기', true), { ...choice('offset_axis', 'Offset Direction', '놓는 방향', '+X', AXES), when: (p) => p.offset }, { ...num('offset_amount', 'Distance', '간격', 0.1, -1e6, 1e6, 0.1), when: (p) => p.offset },
      ...MATERIAL_PROPS, ...TEXTURE_PROPS,
    ],
    exec: (ctx, p) => {
      const images = (p.images ?? []).map((id) => ctx.doc.images.find((i) => i.id === id || i.name === id)).filter(Boolean);
      if (!images.length) return ctx.openPlanes?.(p) ? undefined : 'CANCELLED';
      addPicturePlanes(ctx, images, p);
      return undefined;
    },
  });
  register({
    id: 'image.convert_to_mesh_plane', en: 'Convert to Mesh Plane', ko: '메쉬 평면으로 바꾸기', icon: 'planes', category: 'object', poll: (ctx) => inObject(ctx) && pictureEmpties(ctx.doc).length > 0,
    props: [choice('name_from', 'Name After', '이름', 'OBJECT', ['OBJECT', 'IMAGE']), bool('delete_ref', 'Delete Reference Object', '원래 오브젝트 지우기', true), ...MATERIAL_PROPS, ...TEXTURE_PROPS],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const made = [];
      for (const ref of pictureEmpties(doc)) {
        const image = doc.images.find((i) => i.id === ref.data.image);
        const [w, h] = sizeOf(ctx, image);
        const k = (ref.data.size ?? 1) / Math.max(w, h);
        const material = pictureMaterial(doc, image, p);
        const obj = addObject(doc, { ...structuredClone({ ...ref, cache: {} }), id: newId('ob'), type: 'MESH', name: p.name_from === 'IMAGE' ? material.name : ref.name, data: rectangle(w * k, h * k, ref.data.offset), materials: [material.id], modifiers: [] });
        if (p.delete_ref) { for (const o of doc.objects) if (o.parent === ref.id) o.parent = obj.id; removeObject(doc, ref.id); if (p.name_from === 'OBJECT') obj.name = ref.name; }
        made.push(obj);
      }
      doc.selected = made.map((o) => o.id);
      doc.activeId = made.at(-1).id;
    },
  });
}
