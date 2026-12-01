// 3D models (PowerPoint 3D Models / Keynote 3D objects): loading (.glb .gltf .obj .stl .fbx)
// with the vendored three.js, and drawing a view into any 2D canvas. One shared WebGL
// renderer draws every view (editor, show, thumbnails' snapshots), so many models on many
// slides never run out of WebGL contexts.
import * as THREE from '../../vendor/three/three.module.min.js';
import { GLTFLoader } from '../../vendor/three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from '../../vendor/three/addons/loaders/OBJLoader.js';
import { STLLoader } from '../../vendor/three/addons/loaders/STLLoader.js';
import { FBXLoader } from '../../vendor/three/addons/loaders/FBXLoader.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';

const D2R = Math.PI / 180;
const cache = new Map();   // key (url or id) → Promise<Object3D>
let R = null;              // { renderer, scene, camera, env, root }

function shared() {
  if (R) return R;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 5, 4);
  scene.add(key);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  const root = new THREE.Group();
  scene.add(root);
  renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); R = null; });
  R = { renderer, scene, camera, root };
  return R;
}

/** Centre the object on the origin and scale it to a 2-unit box. */
function normalize(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const k = 2 / (Math.max(size.x, size.y, size.z) || 1);
  const wrap = new THREE.Group();
  obj.position.sub(c);
  wrap.add(obj);
  wrap.scale.setScalar(k);
  const outer = new THREE.Group();
  outer.add(wrap);
  return outer;
}

function material(color) {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(color || '#b8c2cf'), metalness: 0.15, roughness: 0.55 });
}

/** bytes (ArrayBuffer | Uint8Array) + format → normalized Object3D. */
export async function parseModel(bytes, format, { color } = {}) {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const fmt = String(format || 'glb').toLowerCase();
  let obj, gltfClips = null;
  if (fmt === 'glb' || fmt === 'gltf') {
    const data = fmt === 'gltf' ? new TextDecoder().decode(buf) : buf;
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(data, '', res, (e) => rej(e instanceof Error ? e : new Error(String(e?.message || e)))));
    obj = gltf.scene || gltf.scenes?.[0];
    gltfClips = gltf.animations || [];
  } else if (fmt === 'obj') {
    obj = new OBJLoader().parse(new TextDecoder().decode(buf));
    obj.traverse((n) => { if (n.isMesh) n.material = material(color); });
  } else if (fmt === 'stl') {
    const geo = new STLLoader().parse(buf);
    geo.computeVertexNormals();
    obj = new THREE.Mesh(geo, geo.hasColors ? new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.1, roughness: 0.6 }) : material(color));
  } else if (fmt === 'fbx') {
    obj = new FBXLoader().parse(buf, '');
  } else throw new Error(`unsupported 3D format: ${format}`);
  if (!obj) throw new Error('empty 3D model');
  const clips = fmt === 'glb' || fmt === 'gltf' ? (gltfClips || []) : (obj.animations || []);
  const out = normalize(obj);
  out.userData.clips = clips;          // glTF / FBX skeletal and keyframe animations
  out.userData.mixRoot = obj;
  return out;
}

/** Cached load from a URL (blob: / data:) or bytes. */
export function loadModel(key, getBytes, format, opts) {
  const k = `${key}|${format}|${opts?.color || ''}`;
  if (!cache.has(k)) {
    const p = (async () => parseModel(await getBytes(), format, opts))();
    p.catch(() => cache.delete(k));
    cache.set(k, p);
  }
  return cache.get(k);
}
export const loadModelUrl = (url, format, opts) => loadModel(url, async () => new Uint8Array(await (await fetch(url)).arrayBuffer()), format, opts);

/**
 * Draw `model` into `target` (a 2D canvas) at w × h device px.
 * params: { rot: {x,y,z} deg, zoom, pan: {x,y} (fractions of the view), anim: { yaw, pitch, roll, lift, scale } }
 */
export function renderModel(model, params, target, w, h) {
  const { renderer, scene, camera, root } = shared();
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (renderer.domElement.width !== w || renderer.domElement.height !== h) renderer.setSize(w, h, false);
  const a = params.anim || {};
  poseClip(model, params.clip);
  const rot = params.rot || { x: 0, y: 0, z: 0 };
  model.rotation.order = 'YXZ';
  model.rotation.set(((rot.x || 0) + (a.pitch || 0)) * D2R, ((rot.y || 0) + (a.yaw || 0)) * D2R, ((rot.z || 0) + (a.roll || 0)) * D2R);
  model.position.set(0, a.lift || 0, 0);
  model.scale.setScalar(a.scale ?? 1);
  root.clear();
  root.add(model);
  camera.aspect = w / h;
  const zoom = Math.max(0.1, params.zoom || 1);
  // fit the 2-unit box (bounding sphere radius √3) in the narrower side
  const fov = camera.fov * D2R;
  const fitH = Math.sqrt(3) / Math.tan(fov / 2);
  const dist = (camera.aspect < 1 ? fitH / camera.aspect : fitH) / zoom;
  const pan = params.pan || { x: 0, y: 0 };
  const viewH = 2 * dist * Math.tan(fov / 2);
  camera.position.set(-pan.x * viewH * camera.aspect, pan.y * viewH, dist);
  camera.lookAt(camera.position.x, camera.position.y, 0);
  camera.near = Math.max(0.01, dist - 4); camera.far = dist + 6;
  camera.updateProjectionMatrix();
  renderer.setClearColor(0x000000, 0);
  renderer.render(scene, camera);
  root.remove(model);
  if (target) {
    if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
    const g = target.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.drawImage(renderer.domElement, 0, 0);
  }
  return renderer.domElement;
}

/** Names of the model's animations (glTF / FBX). */
export const clipNames = (model) => (model?.userData?.clips || []).map((c, i) => c.name || `Animation ${i + 1}`);

/** Pose the model at an animation time: clip = { index, time (s), loop } or null (rest pose). */
function poseClip(model, clip) {
  const clips = model.userData?.clips;
  if (!clips?.length) return;
  const u = model.userData;
  if (!u.mixer) u.mixer = new THREE.AnimationMixer(u.mixRoot || model);
  const idx = clip ? Math.min(clips.length - 1, Math.max(0, clip.index || 0)) : -1;
  if (u.actionIdx !== idx) {
    u.mixer.stopAllAction();
    u.action = idx >= 0 ? u.mixer.clipAction(clips[idx]) : null;
    if (u.action) u.action.play();
    u.actionIdx = idx;
  }
  if (!u.action) { u.mixer.setTime(0); return; }
  const dur = clips[idx].duration || 0;
  let t = Math.max(0, clip.time || 0);
  if (dur > 0) t = clip.loop === false ? Math.min(t, dur - 1e-4) : t % dur;
  u.mixer.setTime(t);
}

/** PNG bytes of a view (the element's `poster`: thumbnails, export, print). */
export async function snapshotPng(model, params, w, h) {
  const cv = document.createElement('canvas');
  renderModel(model, params, cv, w, h);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export function webglAvailable() {
  try { shared(); return true; } catch { return false; }
}

/** Interpolated 3D animation state from the custom properties effects.js animates. */
export function animFromStyle(cs) {
  const n = (name, d) => { const v = parseFloat(cs.getPropertyValue(name)); return Number.isFinite(v) ? v : d; };
  return { yaw: n('--m3d-yaw', 0), pitch: n('--m3d-pitch', 0), roll: n('--m3d-roll', 0), lift: n('--m3d-lift', 0), scale: n('--m3d-scale', 1) };
}
