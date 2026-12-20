// Edit Voxel Size in the 3D view: a grid as fine as the voxels lies on the side of the object that faces the view. Moving sideways makes it coarser
// or finer, with Shift slowly; a click keeps the size, Esc or the right button leaves it.
import * as THREE from 'three';
import { evaluatedMesh, worldMatrix } from '../core/doc.js';
import { t } from './i18n.js';

/** Lines of a grid over the side of the box that faces the eye, no more than `most` each way. */
export function voxelGrid(lo, hi, eye, size, most = 400) {
  const mid = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  const reach = [0, 1, 2].map((k) => Math.abs(eye[k] - mid[k]) / Math.max(1e-6, hi[k] - lo[k]));
  const axis = reach.indexOf(Math.max(...reach));
  const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
  const at = eye[axis] > mid[axis] ? hi[axis] : lo[axis];
  const out = [];
  for (const [a, b] of [[u, v], [v, u]]) {
    const step = Math.max(size, (hi[a] - lo[a]) / most);
    for (let i = 0, x = lo[a]; x <= hi[a] + 1e-9; i++, x = lo[a] + i * step) for (const end of [lo[b], hi[b]]) { const p = [0, 0, 0]; p[axis] = at; p[a] = x; p[b] = end; out.push(...p); }
  }
  return out;
}

export function editVoxelSize(app, { root, scene, camera, redraw, obj }) {
  const mesh = evaluatedMesh(app.doc, obj) ?? obj.data;
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of mesh.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  if (!(lo[0] <= hi[0])) return null;
  const start = obj.data.remeshVoxelSize ?? 0.1;
  let size = start;
  const matrix = worldMatrix(app.doc, obj).clone();
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld).applyMatrix4(matrix.clone().invert()).toArray();
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffa030, depthTest: false, transparent: true, opacity: 0.8 }));
  lines.matrixAutoUpdate = false;
  lines.matrix.copy(matrix);
  lines.renderOrder = 20;
  scene.add(lines);
  const draw = () => {
    lines.geometry.dispose();
    lines.geometry = new THREE.BufferGeometry();
    lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(voxelGrid(lo, hi, eye, size), 3));
    app.status(`${t('Voxel Size', '복셀 크기')}: ${size.toPrecision(3)} · ${t('move sideways, click to keep, Esc to leave', '옆으로 움직여 조절, 클릭하면 확정, Esc 로 취소')}`);
    redraw();
  };
  let last = null;
  const cover = document.createElement('div');
  cover.className = 'view-cover';
  cover.dataset.testid = 'voxel-size-edit';
  const end = (keep) => {
    cover.remove();
    window.removeEventListener('keydown', key, true);
    scene.remove(lines);
    lines.geometry.dispose();
    lines.material.dispose();
    app.status('');
    if (keep) app.op('object.voxel_size_edit', { size }); else redraw();
  };
  const key = (e) => { if (e.key !== 'Escape' && e.key !== 'Enter') return; e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter'); };
  cover.addEventListener('pointermove', (e) => {
    if (last !== null) size = Math.max(0.0001, size * Math.exp((e.clientX - last) * (e.shiftKey ? 0.001 : 0.008)));
    last = e.clientX;
    draw();
  });
  cover.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); end(e.button === 0); });
  cover.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  window.addEventListener('keydown', key, true);
  root.append(cover);
  draw();
  return { size: () => size, end };
}
