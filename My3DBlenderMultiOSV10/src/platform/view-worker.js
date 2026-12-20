// A worker of the path-traced viewport: keeps the scene, takes a new camera without being sent it all again, and adds up samples row by row.
import { buildBVH, renderRows } from '../core/pathtracer.js';

let scene = null;
let bvh = null;

self.onmessage = ({ data: m }) => {
  if (m.type === 'scene') { scene = m.scene; bvh = buildBVH(scene.positions); return; }
  if (m.type === 'view') { Object.assign(scene, { camera: m.camera, width: m.width, height: m.height }); return; }
  const { job, y0, y1, firstSample, samples } = m;
  const count = scene.width * (y1 - y0);
  const data = new Float32Array(count * 4);
  const guide = m.guide ? { albedo: new Float32Array(count * 3), normal: new Float32Array(count * 3) } : null;
  const aovs = guide ? { depth: new Float32Array(count), normal: new Float32Array(count * 3), guide } : null;
  renderRows(scene, bvh, y0, y1, data, { samples, firstSample, baseRow: y0, aovs });
  self.postMessage({ job, y0, y1, data, guide }, [data.buffer, ...(guide ? [guide.albedo.buffer, guide.normal.buffer] : [])]);
};
