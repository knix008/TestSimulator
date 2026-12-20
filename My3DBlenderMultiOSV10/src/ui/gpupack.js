// A scene's triangles and their BVH as numbers for the graphics card. Apart from the rest of gpuscene.js so that a worker can do it with little to load.
import { buildBVH } from '../core/bvh.js';
import { GpuUnsupported } from './gpudevice.js';
import { t } from './i18n.js';

export const FACE_TEXELS = 4;

/**
 * Triangles in BVH order and the BVH itself. `tris`: three texels a triangle, a corner each with its U. `faces`: three corner normals each with
 * their V, then (material, object × 64 + the kinds of rays that meet it, its placed copy, what hair or particle it is of). `nodes`: two texels, (box low, kind) and (box high, at): a
 * leaf has its triangle count and first triangle, an inner node −1 − axis (3 more when its left child lies on the far side) and its right child;
 * its left child is the next node.
 * When triangles move while the shutter is open (scene.shutter) a node has a third texel, which of the boxes that move it has (from 1), and after the nodes come, at `at`: the rows of
 * the triangles, four in a texel; those boxes, two texels a moment; the rows, three corners and three normals a moment; the same six of each that stands still.
 */
export function packSceneForGPU(scene) {
  const { positions, normals, uvs, triMat, triObj, triPlace, triInfo, triRays, vertexColors } = scene;
  // Both in one number, as far as a float holds whole ones.
  if ((scene.crypto?.objectNames.length ?? 0) > 2 ** 18) throw new GpuUnsupported(t('The scene is too large for this graphics card.', '장면이 이 그래픽 카드에 너무 큽니다.'));
  const { shutter = null } = scene;
  const bvh = buildBVH(positions, shutter);
  const count = positions.length / 9;
  const tris = new Float32Array(Math.max(1, count) * 12);
  const faces = new Float32Array(Math.max(1, count) * FACE_TEXELS * 4);
  const colors = vertexColors ? new Float32Array(count * 12) : null;
  for (let i = 0; i < count; i++) {
    const s = bvh.order[i];
    for (let k = 0; k < 3; k++) {
      for (let c = 0; c < 3; c++) {
        tris[i * 12 + k * 4 + c] = positions[s * 9 + k * 3 + c];
        faces[(i * FACE_TEXELS + k) * 4 + c] = normals[s * 9 + k * 3 + c];
        if (colors) colors[i * 12 + k * 4 + c] = vertexColors[s * 9 + k * 3 + c];
      }
      tris[i * 12 + k * 4 + 3] = uvs[s * 6 + k * 2];
      faces[(i * FACE_TEXELS + k) * 4 + 3] = uvs[s * 6 + k * 2 + 1];
    }
    faces.set([triMat[s], triObj[s] * 64 + (triRays?.[s] ?? 63), triPlace?.[s] ?? -1, triInfo?.[s] ?? 0], (i * FACE_TEXELS + 3) * 4);
  }
  const nodes = new Float32Array(Math.max(1, bvh.nodes.length) * 8);
  let deepest = 0;
  const depths = new Int32Array(bvh.nodes.length);
  bvh.nodes.forEach((n, i) => {
    let [kind, at] = [n.end - n.start, n.start];
    if (n.left >= 0) {
      if (n.left !== i + 1) throw new Error('BVH order');
      const [a, b] = [bvh.nodes[n.left].box, bvh.nodes[n.right].box];
      const apart = [0, 1, 2].map((k) => b[k] + b[k + 3] - a[k] - a[k + 3]);
      const axis = [0, 1, 2].reduce((x, y) => (Math.abs(apart[y]) > Math.abs(apart[x]) ? y : x), 0);
      [kind, at] = [-1 - axis - (apart[axis] < 0 ? 3 : 0), n.right];
      depths[n.left] = depths[n.right] = depths[i] + 1;
      deepest = Math.max(deepest, depths[i] + 1);
    }
    nodes.set([n.box[0], n.box[1], n.box[2], kind, n.box[3], n.box[4], n.box[5], at], i * 8);
  });
  const packed = { tris, faces, nodes, colors, bvh, order: bvh.order, stack: deepest + 2 };
  return bvh.moving ? { ...packed, ...packMoves(scene, bvh, nodes) } : packed;
}
function packMoves(scene, { nodes, order }, boxes) {
  const { samples, row, positions, normals } = scene.shutter;
  const swept = nodes.filter((n) => n.sweep);
  const rows = positions.length / (samples * 9);
  const at = { row: nodes.length * 3 };
  at.box = at.row + Math.ceil(order.length / 4);
  at.sweep = at.box + swept.length * samples * 2;
  at.still = at.sweep + rows * samples * 6;
  const length = at.still + order.reduce((n, t) => n + (row[t] < 0 ? 6 : 0), 0);
  if (length * 4 > 2 ** 29) throw new GpuUnsupported(t('The scene is too large for this graphics card.', '장면이 이 그래픽 카드에 너무 큽니다.'));
  const out = new Float32Array(length * 4);
  let own = 0;
  nodes.forEach((n, i) => {
    out.set(boxes.subarray(i * 8, i * 8 + 8), i * 12);
    if (!n.sweep) return;
    for (let s = 0; s < samples; s++) for (let k = 0; k < 6; k++) out[(at.box + (own * samples + s) * 2 + (k > 2 ? 1 : 0)) * 4 + (k % 3)] = n.sweep[s * 6 + k];
    out[i * 12 + 8] = ++own;
  });
  const write = (texel, table, corner) => { for (let c = 0; c < 3; c++) out[texel * 4 + c] = table[corner * 3 + c]; };
  let still = 0;
  order.forEach((t, i) => {
    out[at.row * 4 + i] = row[t] < 0 ? -1 - still : row[t];
    if (row[t] >= 0) return;
    for (let k = 0; k < 3; k++) { write(at.still + still * 6 + k, scene.positions, t * 3 + k); write(at.still + still * 6 + 3 + k, scene.normals, t * 3 + k); }
    still++;
  });
  for (const [table, first] of [[positions, 0], [normals, 3]]) for (let i = 0, n = table.length / 3; i < n; i++) write(at.sweep + Math.floor(i / 3) * 6 + first + (i % 3), table, i);
  return { nodes: out, at };
}
