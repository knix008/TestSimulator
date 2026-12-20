// How the 3D view draws objects that are there to help: pictures on empties, arrows, cones, speakers, and objects shown as their bounds.
import * as THREE from 'three';

const ring = (r, z, n = 24) => {
  const pairs = [];
  for (let i = 0; i < n; i++) for (const k of [i, i + 1]) { const a = (k / n) * Math.PI * 2; pairs.push([Math.cos(a) * r, Math.sin(a) * r, z]); }
  return pairs;
};
const spokes = (r, z, to, toZ) => [[1, 0], [0, 1], [-1, 0], [0, -1]].flatMap(([x, y]) => [[x * r, y * r, z], [x * to, y * to, toZ]]);

/** A thin cone that stands on Y, as tall as twice its size. */
export const coneLines = (s) => {
  const base = ring(s, 0, 8).map(([x, y]) => [x, 0, y]);
  const pairs = [...base];
  for (let i = 0; i < base.length; i += 2) pairs.push(base[i], [0, 2 * s, 0]);
  return pairs;
};
export const singleArrow = (s) => {
  const [head, side] = [0.75 * s, 0.035 * s];
  const corners = [[side, side, head], [-side, side, head], [-side, -side, head], [side, -side, head]];
  return [[0, 0, 0], [0, 0, head], ...corners.flatMap((c, i) => [c, corners[(i + 1) % 4], c, [0, 0, s]])];
};
export const speakerLines = () => [...ring(0.5, 0.125), ...ring(0.5, -0.125), ...ring(0.25, -0.125), ...ring(0.25, -0.375), ...spokes(0.5, 0.125, 0.5, -0.125), ...spokes(0.25, -0.125, 0.25, -0.375)];
/** The twelve edges of the box round a mesh. */
export function boundsLines(mesh) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const v of mesh?.verts ?? []) for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; }
  if (lo[0] > hi[0]) return [];
  const at = (i) => [0, 1, 2].map((k) => ((i >> k) & 1 ? hi[k] : lo[k]));
  return [0, 1, 2].flatMap((k) => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => !((i >> k) & 1)).flatMap((i) => [at(i), at(i | (1 << k))]));
}

// ─────────────── pictures

/** Where a picture's corners are: the longer side is as long as the empty is big, moved by the offset in parts of the picture. */
export function pictureFrame(data, entry) {
  const [w, h] = [entry?.width || 1, entry?.height || 1];
  const s = data.size ?? 5;
  const [dx, dy] = [(s * w) / Math.max(w, h), (s * h) / Math.max(w, h)];
  const [x, y] = [(data.offset?.[0] ?? -0.5) * dx, (data.offset?.[1] ?? -0.5) * dy];
  return [x, y, x + dx, y + dy];
}
/** Whether the picture shows to a camera: by which way it looks, whether it is orthographic, and whether it looks straight at it. */
export function pictureShows(data, forward, ortho, axis, eye, at) {
  if (ortho ? data.inOrtho === false : data.inPersp === false) return false;
  const to = ortho ? forward : [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]];
  const facing = to[0] * axis[0] + to[1] * axis[1] + to[2] * axis[2];
  if (data.side === 'FRONT' && facing > 0) return false;
  if (data.side === 'BACK' && facing < 0) return false;
  return !data.alongAxis || Math.abs(forward[0] * axis[0] + forward[1] * axis[1] + forward[2] * axis[2]) > 1 - 1e-5;
}

const vertexShader = 'uniform float depth;varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);if(depth>0.0)gl_Position.z=gl_Position.w*0.99999;else if(depth<0.0)gl_Position.z=-gl_Position.w*0.9999;}';
const fragmentShader = 'uniform sampler2D map;uniform float opacity;uniform bool shown;varying vec2 vUv;void main(){if(!shown)discard;gl_FragColor=texture2D(map,vUv);gl_FragColor.a*=opacity;if(gl_FragColor.a<=0.0)discard;\n#include <colorspace_fragment>\n}';

function pictureMesh(data, entry, texture) {
  const [x0, y0, x1, y1] = pictureFrame(data, entry);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, transparent: true, depthWrite: data.depth !== 'BACK' && (data.opacity ?? 1) >= 1, uniforms: { map: { value: texture }, opacity: { value: data.opacity ?? 1 }, shown: { value: true }, depth: { value: data.depth === 'BACK' ? 1 : data.depth === 'FRONT' ? -1 : 0 } } });
  const mesh = new THREE.Mesh(geometry, material);
  if (data.depth === 'FRONT') mesh.renderOrder = 5;
  if (data.depth === 'BACK') mesh.renderOrder = -5;
  const forward = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const [eye, at] = [new THREE.Vector3(), new THREE.Vector3()];
  mesh.onBeforeRender = (_r, _s, camera) => {
    camera.getWorldDirection(forward);
    axis.setFromMatrixColumn(mesh.matrixWorld, 2).normalize();
    eye.setFromMatrixPosition(camera.matrixWorld);
    at.setFromMatrixPosition(mesh.matrixWorld);
    material.uniforms.shown.value = pictureShows(data, forward.toArray(), Boolean(camera.isOrthographicCamera), axis.toArray(), eye.toArray(), at.toArray());
    material.uniformsNeedUpdate = true;
  };
  return mesh;
}

/** Keeps the picture of an image empty up to date; `sync` gives the textures and the colours of what is selected. */
export function updatePicture(sync, obj, item, { hidden, line }) {
  const { data } = obj;
  const is = obj.type === 'EMPTY' && data?.display === 'IMAGE';
  const entry = is && data.image != null ? sync.images?.[data.image] : null;
  const key = is ? JSON.stringify([data, entry?.width, entry?.height, entry?.version ?? 0]) : null;
  if (item.pictureKey !== key || item.pictureEntry !== entry) {
    for (const part of item.picture ?? []) { item.group.remove(part); part.geometry.dispose(); if (part.isMesh) part.material.dispose(); }
    item.picture = null;
    item.pictureKey = key;
    item.pictureEntry = entry;
    if (is) {
      const [x0, y0, x1, y1] = pictureFrame(data, entry);
      const frame = new THREE.BufferGeometry();
      frame.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, 0, x1, y0, 0, x1, y0, 0, x1, y1, 0, x1, y1, 0, x0, y1, 0, x0, y1, 0, x0, y0, 0, ...(entry ? [] : [x0, y0, 0, x1, y1, 0, x0, y1, 0, x1, y0, 0])], 3));
      item.picture = [new THREE.LineSegments(frame, line), ...(entry?.rgba ? [pictureMesh(data, entry, sync.imageTexture(data.image, entry))] : [])];
      for (const part of item.picture) { part.userData.objId = obj.id; item.group.add(part); }
    }
  }
  if (!item.picture) return;
  item.picture[0].material = line;
  for (const part of item.picture) part.visible = !hidden;
}
