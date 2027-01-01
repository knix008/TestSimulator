// 3D file formats: what can be opened, what can be saved, and the code that
// does both with three.js's loaders and exporters.
//
// A model file may refer to other files next to it (an OBJ to its MTL, the
// MTL to its textures, a .gltf to its .bin and pictures). Those are found
// before parsing — `references()` reads the names out of the file — and
// handed to the loader as blob URLs, so the same code works with real paths
// on the desktop and with a multi-file selection in the browser.
import * as THREE from 'three';
// Static on purpose: App.jsx and print3d.js already import exporters.js
// statically, so a dynamic import here could not split it into its own chunk
// (Vite warns "dynamic import will not move module into another chunk").
import * as w from './exporters.js';
import { canvasTextureSampler } from './print3d.js';
import { aciColor, readOFF, readDXF, readX3D } from './readers.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export const IMPORT_FORMATS = [
  { id: 'glb', ext: ['glb', 'vrm'], name: 'glTF Binary' },
  { id: 'gltf', ext: ['gltf'], name: 'glTF' },
  { id: 'obj', ext: ['obj'], name: 'OBJ' },
  { id: 'stl', ext: ['stl'], name: 'STL' },
  { id: 'ply', ext: ['ply'], name: 'PLY' },
  { id: 'fbx', ext: ['fbx'], name: 'FBX' },
  { id: 'dae', ext: ['dae'], name: 'COLLADA' },
  { id: '3mf', ext: ['3mf'], name: '3D Manufacturing' },
  { id: '3ds', ext: ['3ds'], name: '3DS' },
  { id: 'usdz', ext: ['usdz', 'usda', 'usdc', 'usd'], name: 'USD / USDZ' },
  { id: 'wrl', ext: ['wrl', 'vrml'], name: 'VRML' },
  { id: 'vtk', ext: ['vtk', 'vtp'], name: 'VTK' },
  { id: 'amf', ext: ['amf'], name: 'AMF' },
  { id: 'pcd', ext: ['pcd'], name: 'Point Cloud Data' },
  { id: 'xyz', ext: ['xyz'], name: 'XYZ point cloud' },
  { id: 'kmz', ext: ['kmz'], name: 'KMZ (COLLADA)' },
  { id: 'lwo', ext: ['lwo'], name: 'LWO' },
  { id: 'off', ext: ['off'], name: 'Object File Format' },
  { id: 'x3d', ext: ['x3d'], name: 'X3D' },
  { id: 'dxf', ext: ['dxf'], name: 'DXF' },
  { id: 'vox', ext: ['vox'], name: 'Voxel (VOX)' },
  { id: 'md2', ext: ['md2'], name: 'MD2' },
  { id: 'drc', ext: ['drc'], name: 'Draco (DRC)' },
  // A 3D file with the files it needs (an OBJ, its MTL and pictures).
  { id: 'zip', ext: ['zip'], name: 'ZIP' },
];

// `textures`: the pictures go along. Of the rest, `colors: false` keeps the
// shape only; the others get the texture's colours per vertex.
export const EXPORT_FORMATS = [
  { id: 'glb', ext: 'glb', name: 'glTF Binary (.glb)', mime: 'model/gltf-binary', textures: true },
  { id: 'gltf', ext: 'gltf', name: 'glTF (.gltf)', mime: 'model/gltf+json', textures: true },
  { id: 'fbx', ext: 'fbx', name: 'FBX (.fbx)', mime: 'application/octet-stream', textures: true },
  { id: 'obj', ext: 'obj', name: 'OBJ (.obj)', mime: 'text/plain', textures: false },
  { id: 'obj-zip', ext: 'zip', name: 'OBJ + MTL (.zip)', mime: 'application/zip', textures: true },
  { id: 'stl', ext: 'stl', name: 'STL (.stl)', mime: 'model/stl', textures: false, colors: false },
  { id: 'stl-ascii', ext: 'stl', name: 'STL ASCII (.stl)', mime: 'model/stl', textures: false, colors: false },
  { id: 'ply', ext: 'ply', name: 'PLY (.ply)', mime: 'application/octet-stream', textures: false },
  { id: 'ply-ascii', ext: 'ply', name: 'PLY ASCII (.ply)', mime: 'text/plain', textures: false },
  { id: 'usdz', ext: 'usdz', name: 'USDZ (.usdz)', mime: 'model/vnd.usdz+zip', textures: true },
  { id: '3mf', ext: '3mf', name: '3D Manufacturing (.3mf)', mime: 'model/3mf', textures: false },
  { id: 'amf', ext: 'amf', name: 'AMF (.amf)', mime: 'application/x-amf', textures: false },
  { id: 'dae', ext: 'dae', name: 'COLLADA (.dae)', mime: 'model/vnd.collada+xml', textures: false },
  { id: 'wrl', ext: 'wrl', name: 'VRML 2.0 (.wrl)', mime: 'model/vrml', textures: false },
  { id: 'x3d', ext: 'x3d', name: 'X3D (.x3d)', mime: 'model/x3d+xml', textures: false },
  { id: 'vtk', ext: 'vtk', name: 'VTK (.vtk)', mime: 'text/plain', textures: false },
  { id: 'off', ext: 'off', name: 'Object File Format (.off)', mime: 'text/plain', textures: false },
  { id: 'dxf', ext: 'dxf', name: 'DXF (.dxf)', mime: 'image/vnd.dxf', textures: false },
  { id: 'pcd', ext: 'pcd', name: 'Point cloud PCD (.pcd)', mime: 'text/plain', textures: false, points: true },
  { id: 'xyz', ext: 'xyz', name: 'Point cloud XYZ (.xyz)', mime: 'text/plain', textures: false, points: true },
];

// Pictures that can be converted. The engine reads every one of them (Pillow:
// AVIF and WebP built in); the app shows and sends a PNG copy of those the
// web view decodes itself, and the original of the rest (TIFF).
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'webp', 'avif', 'gif', 'bmp', 'dib', 'tif', 'tiff', 'ico', 'svg'];

// Sent as they are: the engine and Stability AI both take these directly.
const PASS_THROUGH = new Set(['png', 'jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'webp']);

export function imageMime(name) {
  const ext = extOf(name);
  if (['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp'].includes(ext)) return 'image/jpeg';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'ico') return 'image/x-icon';
  if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
  if (ext === 'dib') return 'image/bmp';
  return `image/${ext || 'png'}`;
}

/**
 * Turns any picture the web view can decode into PNG bytes (first frame of
 * an animation, transparency kept; an SVG drawn at least 1024 px wide), so
 * the engine and the paid API get one plain format. Pictures that need no
 * change, and those the web view cannot decode (TIFF), come back as null:
 * the original bytes go to the engine, which reads them itself.
 */
export async function normalizeImage(name, data) {
  const ext = extOf(name);
  if (PASS_THROUGH.has(ext)) return null;
  const blob = new Blob([data], { type: imageMime(name) });
  let source = null;
  let width = 0;
  let height = 0;
  try {
    if (ext === 'svg') {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
        const scale = Math.max(1, 1024 / Math.max(1, img.naturalWidth || 1024));
        width = Math.round((img.naturalWidth || 1024) * scale);
        height = Math.round((img.naturalHeight || 1024) * scale);
        source = img;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(source, 0, 0, width, height);
        return await canvasPng(canvas);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    source = await createImageBitmap(blob);
    width = source.width;
    height = source.height;
  } catch {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(source, 0, 0);
  source.close?.();
  return canvasPng(canvas);
}

async function canvasPng(canvas) {
  const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return out ? new Uint8Array(await out.arrayBuffer()) : null;
}

export const MODEL_EXTENSIONS = IMPORT_FORMATS.flatMap((f) => f.ext);

// Every 3D format once, for the program information: what can be opened, what
// can be saved, and what a saved file keeps (textures | colors | shape | points).
export function formatTable() {
  const rows = IMPORT_FORMATS.map((f) => {
    const out = EXPORT_FORMATS.find((e) => e.ext === f.ext[0]);
    return {
      id: f.id, name: f.name, ext: f.ext, open: true, save: !!out,
      keeps: !out ? '' : out.textures ? 'textures' : out.points ? 'points' : out.colors === false ? 'shape' : 'colors',
    };
  });
  return rows.sort((a, b) => Number(b.save) - Number(a.save));
}

// The format of a file name typed or picked in the save dialog, or null.
export const exportFormatOf = (name) => EXPORT_FORMATS.find((f) => f.ext === extOf(name)) || null;

export function extOf(name) {
  const m = /\.([^./\\]+)$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

export function baseOf(name) {
  return String(name || '').split(/[\\/]/).pop();
}

export function formatOf(name) {
  const ext = extOf(name);
  return IMPORT_FORMATS.find((f) => f.ext.includes(ext)) || null;
}

export const isModelFile = (name) => !!formatOf(name);
export const isImageFile = (name) => IMAGE_EXTENSIONS.includes(extOf(name));

export function exportFormat(id) {
  return EXPORT_FORMATS.find((f) => f.id === id) || EXPORT_FORMATS[0];
}

// The file name to save `name` as in `formatId`.
export function exportName(name, formatId) {
  const fmt = exportFormat(formatId);
  const stem = baseOf(name || 'model').replace(/\.[^.]+$/, '') || 'model';
  return `${stem}.${fmt.ext}`;
}

const text = (data) => new TextDecoder().decode(data instanceof Uint8Array ? data : new Uint8Array(data));

// The start of an AMF file as text (it may be zipped: then no unit is read).
const amfText = (data, size = 4096) => {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  return u8[0] === 0x50 && u8[1] === 0x4b ? '' : text(u8.subarray(0, size));
};

const toArrayBuffer = (data) => {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  return u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer;
};

// Names of the files a model refers to, as written in it (relative paths).
export function references(name, data) {
  const ext = extOf(name);
  const out = new Set();
  const add = (u) => {
    const v = String(u || '').trim();
    if (v && !/^(data|blob|https?):/i.test(v)) out.add(decodeURIComponent(v.replace(/\\/g, '/')));
  };
  try {
    if (ext === 'gltf') {
      const json = JSON.parse(text(data));
      for (const b of json.buffers || []) add(b.uri);
      for (const im of json.images || []) add(im.uri);
    } else if (ext === 'obj') {
      for (const m of text(data).matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)) add(m[1]);
    } else if (ext === 'mtl') {
      for (const m of text(data).matchAll(/^\s*(?:map_\w+|bump|disp|decal|refl|norm)\s+(.+?)\s*$/gim)) {
        // Options (-bm 1, -s 1 1 1 …) come before the file name, which is last.
        const parts = m[1].split(/\s+/);
        add(parts[parts.length - 1]);
      }
    } else if (ext === 'dae') {
      for (const m of text(data).matchAll(/<init_from>\s*([^<]+?)\s*<\/init_from>/g)) add(m[1]);
    }
  } catch { /* an unreadable reference list just means nothing extra is loaded */ }
  return [...out];
}

// Gathers the main file and everything it refers to (and, for OBJ, what its
// MTL refers to). `read(relPath)` returns the bytes or null.
export async function gatherFiles(main, read) {
  const files = new Map([[baseOf(main.name), main.data]]);
  const queue = references(main.name, main.data);
  const seen = new Set();
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    let data = null;
    try { data = await read(rel); } catch { data = null; }
    if (!data) continue;
    files.set(rel, data);
    files.set(baseOf(rel), data);
    for (const more of references(rel, data)) queue.push(more);
  }
  return files;
}

function mimeFor(name) {
  const ext = extOf(name);
  return {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    bmp: 'image/bmp', ktx2: 'image/ktx2', tga: 'image/x-tga',
  }[ext] || 'application/octet-stream';
}

// A LoadingManager that serves `files` (name → bytes) as blob URLs, matched
// by the path written in the model or by its base name.
function managerFor(files) {
  const urls = new Map();
  const blobs = [];
  for (const [name, data] of files) {
    const url = URL.createObjectURL(new Blob([data], { type: mimeFor(name) }));
    blobs.push(url);
    urls.set(name.toLowerCase(), url);
  }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(data|blob):/i.test(url)) return url;
    const clean = decodeURIComponent(String(url).split(/[?#]/)[0]).replace(/\\/g, '/').replace(/^\.\//, '');
    return urls.get(clean.toLowerCase()) || urls.get(baseOf(clean).toLowerCase()) || url;
  });
  return { manager, dispose: () => blobs.forEach((u) => URL.revokeObjectURL(u)) };
}

// The 3D file in a zip and its companions, named as seen from its folder.
function unpack(name, data) {
  const files = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
  const names = Object.keys(files).filter((n) => !n.endsWith('/') && !/(^|\/)(__MACOSX|\.)/.test(n));
  const rank = (n) => IMPORT_FORMATS.findIndex((f) => f.id !== 'zip' && f.ext.includes(extOf(n)));
  const main = names.filter((n) => rank(n) >= 0).sort((a, b) => rank(a) - rank(b) || a.length - b.length)[0];
  if (!main) throw new Error(`No 3D file in ${baseOf(name)}`);
  const dir = main.slice(0, main.lastIndexOf('/') + 1);
  const rest = new Map();
  for (const n of names) rest.set(n.startsWith(dir) ? n.slice(dir.length) : n, files[n]);
  return { name: baseOf(main), data: files[main], files: rest };
}

// Parses a model. Returns { object, animations, format }.
export async function loadModel(name, data, files = new Map()) {
  const fmt = formatOf(name);
  if (!fmt) throw new Error(`Unsupported 3D file: ${baseOf(name)}`);
  if (fmt.id === 'zip') {
    const inner = unpack(name, data);
    return { ...await loadModel(inner.name, inner.data, inner.files), format: 'zip' };
  }
  const all = new Map(files);
  all.set(baseOf(name), data);
  const { manager, dispose } = managerFor(all);
  try {
    const result = await parse(fmt.id, name, data, manager, all);
    litAlike(result.object);
    return { ...result, format: fmt.id };
  } finally {
    // Textures have been read into images by now; give the loaders a moment.
    setTimeout(dispose, 5000);
  }
}

function meshFromGeometry(geometry, points = false) {
  geometry.computeBoundingSphere();
  if (!geometry.getAttribute('normal') && !points) geometry.computeVertexNormals();
  const hasColor = !!geometry.getAttribute('color');
  if (points || !geometry.index && geometry.getAttribute('position') && !geometry.getAttribute('normal')) {
    const size = (geometry.boundingSphere?.radius || 1) / 300;
    return new THREE.Points(geometry, new THREE.PointsMaterial({ size, vertexColors: hasColor, color: hasColor ? 0xffffff : 0xcfcfcf }));
  }
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: hasColor ? 0xffffff : 0xc8c8c8, vertexColors: hasColor, roughness: 0.7, metalness: 0.05,
  }));
}

// The loaders of the older formats make Phong and Lambert materials, which the
// surroundings do not light: those models showed much darker than the same
// model as glTF. They get the glTF kind of material, with what they had.
function litAlike(object) {
  const done = new Map();
  const alike = (m) => {
    if (!m || !(m.isMeshPhongMaterial || m.isMeshLambertMaterial)) return m;
    if (!done.has(m)) {
      const s = new THREE.MeshStandardMaterial({
        roughness: m.isMeshPhongMaterial ? Math.min(0.9, Math.max(0.3, Math.sqrt(2 / (2 + (m.shininess || 0))))) : 0.8, metalness: 0,
      });
      for (const key of ['name', 'map', 'aoMap', 'aoMapIntensity', 'lightMap', 'emissiveMap', 'emissiveIntensity', 'bumpMap', 'bumpScale', 'normalMap', 'normalMapType',
        'displacementMap', 'displacementScale', 'displacementBias', 'alphaMap', 'alphaTest', 'opacity', 'transparent', 'side', 'vertexColors', 'flatShading',
        'wireframe', 'depthTest', 'depthWrite', 'visible', 'userData']) if (m[key] !== undefined) s[key] = m[key];
      s.color.copy(m.color);
      s.emissive.copy(m.emissive);
      if (m.normalScale) s.normalScale.copy(m.normalScale);
      done.set(m, s);
    }
    return done.get(m);
  };
  object.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map(alike) : alike(o.material);
    // Coloured 3MF meshes come without normals: lit wrongly, as if white.
    if (o.geometry.getAttribute('position') && !o.geometry.getAttribute('normal')) o.geometry = toCreasedNormals(o.geometry, THREE.MathUtils.degToRad(40));
  });
}

// A glTF primitive with no material gets the spec's default one: fully
// metallic and fully rough, which takes no diffuse light at all, so the lights
// barely change it (TripoSR's vertex-coloured meshes came this way). It gets
// the same plain surface as the other formats instead.
function plainDefaultMaterials(gltf) {
  const json = gltf.parser?.json;
  if (!json) return;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const at = gltf.parser.associations.get(o);
    const prim = at && json.meshes?.[at.meshes]?.primitives?.[at.primitives];
    if (!prim || prim.material !== undefined) return;
    for (const m of [].concat(o.material)) {
      if (!m.isMeshStandardMaterial) continue;
      m.metalness = 0.05;
      m.roughness = 0.7;
    }
  });
}

// What a glTF file says it needs, e.g. KHR_texture_basisu.
function gltfExtensions(id, data) {
  try {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return JSON.parse(text(id === 'glb' ? u8.subarray(20, 20 + view.getUint32(12, true)) : u8)).extensionsUsed || [];
  } catch { return []; }
}

// The decoders copied by scripts/sync-codecs.mjs.
const CODECS = './codecs/';

async function dracoLoader() {
  const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
  return new DRACOLoader().setDecoderPath(`${CODECS}draco/`);
}

// Textures that only the graphics card can read become ordinary pictures:
// exporting, painting and printing need their pixels.
async function plainTextures(object, renderer) {
  const { decompress } = await import('three/examples/jsm/utils/WebGLTextureUtils.js');
  const done = new Map();
  object.traverse((o) => {
    for (const m of [].concat(o.material || [])) {
      for (const [key, tex] of Object.entries(m)) {
        if (!tex?.isCompressedTexture) continue;
        if (!done.has(tex)) {
          const plain = decompress(tex, 4096, renderer);
          for (const k of ['channel', 'rotation', 'anisotropy']) plain[k] = tex[k];
          for (const k of ['offset', 'repeat', 'center']) plain[k].copy(tex[k]);
          done.set(tex, plain);
        }
        m[key] = done.get(tex);
        m.needsUpdate = true;
      }
    }
  });
  for (const tex of done.keys()) tex.dispose();
}

// The colours of an AMF's vertices, which the loader leaves out: its meshes
// have the vertices of their <mesh> in the same order.
function amfColors(object, source) {
  if (!/<vertex>[\s\S]{0,400}?<color>/.test(source)) return;
  const lists = [...source.matchAll(/<vertices>([\s\S]*?)<\/vertices>/g)].map((m) => m[1].split('</vertex>').slice(0, -1));
  const value = (s, k) => Number(new RegExp(`<${k}>\\s*([^<]+?)\\s*</${k}>`).exec(s)?.[1] ?? 1);
  let at = 0;
  object.traverse((o) => {
    if (!o.isMesh) return;
    const count = o.geometry.getAttribute('position').count;
    while (at < lists.length && lists[at].length !== count) at++;
    if (at >= lists.length) return;
    const c = new THREE.Color();
    const colors = new Float32Array(count * 3);
    lists[at].forEach((v, i) => {
      const s = v.slice(v.indexOf('<color>'));
      c.setRGB(value(s, 'r'), value(s, 'g'), value(s, 'b'), THREE.SRGBColorSpace).toArray(colors, i * 3);
    });
    if (!lists[at].some((v) => v.includes('<color>'))) return;
    o.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    o.material = [].concat(o.material)[0].clone();
    o.material.color.set(0xffffff);
    o.material.vertexColors = true;
  });
}

async function parse(id, name, data, manager, files) {
  const buffer = () => toArrayBuffer(data);
  switch (id) {
    case 'glb':
    case 'gltf': {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader(manager);
      const uses = gltfExtensions(id, data);
      const draco = uses.includes('KHR_draco_mesh_compression') ? await dracoLoader() : null;
      if (draco) loader.setDRACOLoader(draco);
      if (uses.includes('KHR_meshopt_compression')) throw new Error('KHR_meshopt_compression is not supported (EXT_meshopt_compression is)');
      if (uses.includes('EXT_meshopt_compression')) {
        const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
        loader.setMeshoptDecoder(MeshoptDecoder);
      }
      let ktx2 = null;
      let renderer = null;
      if (uses.includes('KHR_texture_basisu')) {
        const { KTX2Loader } = await import('three/examples/jsm/loaders/KTX2Loader.js');
        renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
        ktx2 = new KTX2Loader(manager).setTranscoderPath(`${CODECS}basis/`).detectSupport(renderer);
        loader.setKTX2Loader(ktx2);
      }
      try {
        const gltf = await loader.parseAsync(id === 'glb' ? buffer() : text(data), '');
        plainDefaultMaterials(gltf);
        if (renderer) await plainTextures(gltf.scene, renderer);
        return { object: gltf.scene, animations: gltf.animations || [] };
      } finally {
        draco?.dispose();
        ktx2?.dispose();
        renderer?.dispose();
        renderer?.forceContextLoss();
      }
    }
    case 'obj': {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js');
      const loader = new OBJLoader(manager);
      const source = text(data);
      const lib = /^\s*mtllib\s+(.+?)\s*$/m.exec(source)?.[1].replace(/\\/g, '/').replace(/^\.\//, '');
      const mtl = lib && [...files].find(([n]) => n.toLowerCase() === lib.toLowerCase() || baseOf(n).toLowerCase() === baseOf(lib).toLowerCase());
      if (mtl) {
        // Without an MTL next to it: grey material.
        const materials = new MTLLoader(manager).parse(text(mtl[1]), '');
        materials.preload();
        loader.setMaterials(materials);
      }
      return { object: loader.parse(source), animations: [] };
    }
    case 'stl': {
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
      return { object: meshFromGeometry(new STLLoader(manager).parse(buffer())), animations: [] };
    }
    case 'ply': {
      const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
      const geometry = new PLYLoader(manager).parse(buffer());
      return { object: meshFromGeometry(geometry, !geometry.index), animations: [] };
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      const object = new FBXLoader(manager).parse(buffer(), '');
      return { object, animations: object.animations || [] };
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
      const dae = new ColladaLoader(manager).parse(text(data), '');
      dae.scene.traverse((o) => {
        // The loader reads the colours but does not switch them on.
        if (o.isMesh && o.geometry.getAttribute('color')) for (const m of [].concat(o.material)) m.vertexColors = true;
      });
      return { object: dae.scene, animations: dae.scene.animations || [] };
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
      return { object: new ThreeMFLoader(manager).parse(buffer()), animations: [] };
    }
    case '3ds': {
      const { TDSLoader } = await import('three/examples/jsm/loaders/TDSLoader.js');
      return { object: new TDSLoader(manager).parse(buffer(), ''), animations: [] };
    }
    case 'usdz': {
      const { USDZLoader } = await import('three/examples/jsm/loaders/USDZLoader.js');
      return { object: new USDZLoader(manager).parse(buffer()), animations: [] };
    }
    case 'wrl': {
      const { VRMLLoader } = await import('three/examples/jsm/loaders/VRMLLoader.js');
      return { object: new VRMLLoader(manager).parse(text(data), ''), animations: [] };
    }
    case 'vtk': {
      const { VTKLoader } = await import('three/examples/jsm/loaders/VTKLoader.js');
      return { object: meshFromGeometry(new VTKLoader(manager).parse(buffer(), '')), animations: [] };
    }
    case 'amf': {
      const { AMFLoader } = await import('three/examples/jsm/loaders/AMFLoader.js');
      // The loader turns every unit into millimetres; the numbers are kept as
      // written instead, as for every other format (the viewer's unit setting
      // says what they mean).
      const object = new AMFLoader(manager).parse(buffer());
      // Colours are sRGB in the file; the loader takes them as linear light.
      const made = new Set();
      object.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) made.add(m); });
      for (const m of made) if (m.color.getHexString() !== 'aaaaff') m.color.convertSRGBToLinear();
      amfColors(object, amfText(data, Infinity));
      const unit = /<amf\b[^>]*\bunit\s*=\s*"([^"]+)"/i.exec(amfText(data))?.[1]?.toLowerCase();
      const scale ={ inch: 25.4, feet: 304.8, meter: 1000, micron: 0.001 }[unit];
      if (scale) object.scale.multiplyScalar(1 / scale);
      return { object, animations: [] };
    }
    case 'pcd': {
      const { PCDLoader } = await import('three/examples/jsm/loaders/PCDLoader.js');
      const points = new PCDLoader(manager).parse(buffer());
      return { object: meshFromGeometry(points.geometry, true), animations: [] };
    }
    case 'xyz': {
      const { XYZLoader } = await import('three/examples/jsm/loaders/XYZLoader.js');
      const geometry = new XYZLoader(manager).parse(text(data));
      return { object: meshFromGeometry(geometry, true), animations: [] };
    }
    case 'kmz': {
      const { KMZLoader } = await import('three/examples/jsm/loaders/KMZLoader.js');
      const kmz = new KMZLoader(manager).parse(buffer());
      return { object: kmz.scene, animations: [] };
    }
    case 'lwo': {
      const { LWOLoader } = await import('three/examples/jsm/loaders/LWOLoader.js');
      const lwo = new LWOLoader(manager).parse(buffer(), '', name);
      const group = new THREE.Group();
      for (const m of lwo.meshes) group.add(m);
      return { object: group, animations: lwo.animations || [] };
    }
    case 'off':
    case 'dxf':
    case 'x3d': {
      return { object: { off: readOFF, dxf: readDXF, x3d: readX3D }[id](text(data), manager), animations: [] };
    }
    case 'vox': {
      const { VOXLoader, VOXMesh } = await import('three/examples/jsm/loaders/VOXLoader.js');
      const chunks = new VOXLoader(manager).parse(buffer());
      if (!chunks?.length) throw new Error('Not a readable VOX file');
      const group = new THREE.Group();
      for (const chunk of chunks) group.add(new VOXMesh(chunk));
      return { object: group, animations: [] };
    }
    case 'md2': {
      const { MD2Loader } = await import('three/examples/jsm/loaders/MD2Loader.js');
      const geometry = new MD2Loader(manager).parse(buffer());
      if (!geometry) throw new Error('Not a readable MD2 file');
      return { object: meshFromGeometry(geometry), animations: geometry.animations || [] };
    }
    case 'drc': {
      const draco = await dracoLoader();
      try {
        const geometry = await new Promise((ok, bad) => { draco.parse(buffer(), ok, bad); });
        return { object: meshFromGeometry(geometry, !geometry.index), animations: [] };
      } finally { draco.dispose(); }
    }
    default:
      throw new Error(`Unsupported 3D file: ${baseOf(name)}`);
  }
}

// `object` with every textured mesh replaced by one whose vertices carry the
// texture's colours (the original is not touched).
function painted(object, sampleTexture) {
  let textured = false;
  object.traverse((o) => { if (o.isMesh && [].concat(o.material)[0]?.map && o.geometry.getAttribute('uv')) textured = true; });
  if (!textured || !sampleTexture) return object;
  const meshes = [];
  object.traverse((o) => { if ((o.isMesh || o.isPoints) && o.visible && o.geometry?.getAttribute('position')?.count) meshes.push(o); });
  const colors = w.collectMeshes(object, { sampleTexture });
  const out = new THREE.Group();
  const c = new THREE.Color();
  meshes.forEach((o, i) => {
    const g = new THREE.BufferGeometry();
    for (const key of ['position', 'normal', 'uv', 'color']) if (o.geometry.getAttribute(key)) g.setAttribute(key, o.geometry.getAttribute(key));
    g.setIndex(o.geometry.index);
    const rgb = colors[i].colors;
    if (rgb) {
      const linear = new Float32Array(rgb.length);
      for (let k = 0; k < rgb.length; k += 3) c.setRGB(rgb[k], rgb[k + 1], rgb[k + 2], THREE.SRGBColorSpace).toArray(linear, k);
      g.setAttribute('color', new THREE.BufferAttribute(linear, 3));
    }
    const plain = rgb ? new THREE.MeshStandardMaterial({ vertexColors: true }) : o.material;
    const copy = o.isPoints ? new THREE.Points(g, o.material) : new THREE.Mesh(g, plain);
    copy.name = o.name;
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(o.matrixWorld);
    out.add(copy);
  });
  out.updateMatrixWorld(true);
  return out;
}

// Saves `object` (with its transform) as `formatId`. Returns Uint8Array.
// `units` (the viewer's unit setting) names the unit in the formats that
// record one (3MF, AMF, COLLADA); the numbers themselves are not changed.
export async function exportModel(object, formatId, { units = 'm', name = 'model' } = {}) {
  const fmt = exportFormat(formatId);
  object.updateMatrixWorld(true);
  // Formats without pictures keep a texture's colours in the vertices.
  const sampleTexture = fmt.textures || fmt.colors === false ? null : canvasTextureSampler();
  switch (fmt.id) {
    case 'glb':
    case 'gltf': {
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
      const binary = fmt.id === 'glb';
      const result = await new GLTFExporter().parseAsync(object, { binary, onlyVisible: true, maxTextureSize: 4096 });
      return binary ? new Uint8Array(result) : new TextEncoder().encode(JSON.stringify(result, null, 1));
    }
    case 'obj': {
      return w.writeOBJ(w.collectSurfaces(painted(object, sampleTexture)));
    }
    case 'obj-zip': return w.writeOBJZip(w.collectSurfaces(object), { name: baseOf(name).replace(/\.[^.]+$/, '') || 'model' });
    case 'fbx': {
      const { writeFBX } = await import('./fbx-write.js');
      return writeFBX(w.collectSurfaces(object), { units, picture: w.texturePicture });
    }
    case 'stl':
    case 'stl-ascii': {
      const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
      const binary = fmt.id === 'stl';
      const out = new STLExporter().parse(object, { binary });
      return binary ? new Uint8Array(out.buffer, out.byteOffset, out.byteLength) : new TextEncoder().encode(out);
    }
    case 'ply':
    case 'ply-ascii': {
      const { PLYExporter } = await import('three/examples/jsm/exporters/PLYExporter.js');
      const binary = fmt.id === 'ply';
      const out = await new Promise((resolve) => {
        new PLYExporter().parse(painted(object, sampleTexture), resolve, { binary });
      });
      return binary ? new Uint8Array(out) : new TextEncoder().encode(out);
    }
    case '3mf':
    case 'amf':
    case 'dae':
    case 'wrl':
    case 'vtk':
    case 'off':
    case 'x3d':
    case 'dxf':
    case 'pcd':
    case 'xyz': {
      const meshes = w.collectMeshes(object, { sampleTexture });
      const write = { '3mf': w.write3MF, amf: w.writeAMF, dae: w.writeDAE, wrl: w.writeVRML, vtk: w.writeVTK, off: w.writeOFF, x3d: w.writeX3D, dxf: w.writeDXF, pcd: w.writePCD, xyz: w.writeXYZ }[fmt.id];
      return write(meshes, { units, palette: aciColor });
    }
    case 'usdz': {
      const { USDZExporter } = await import('three/examples/jsm/exporters/USDZExporter.js');
      return new USDZExporter().parseAsync(object);
    }
    default:
      throw new Error(`Unknown format: ${formatId}`);
  }
}

// Counts for the info panel.
export function modelStats(object) {
  let meshes = 0;
  let vertices = 0;
  let triangles = 0;
  let points = 0;
  const materials = new Set();
  const textures = new Set();
  object.traverse((o) => {
    const g = o.geometry;
    if (!g) return;
    const n = g.getAttribute('position')?.count || 0;
    if (o.isPoints) { points += n; return; }
    if (!o.isMesh) return;
    meshes += 1;
    vertices += n;
    triangles += g.index ? g.index.count / 3 : n / 3;
    for (const m of [].concat(o.material || [])) {
      materials.add(m);
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
        if (m[key]) textures.add(m[key]);
      }
    }
  });
  const box = new THREE.Box3().setFromObject(object);
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  return {
    meshes, vertices, triangles: Math.round(triangles), points,
    materials: materials.size, textures: textures.size,
    size: [size.x, size.y, size.z],
  };
}
