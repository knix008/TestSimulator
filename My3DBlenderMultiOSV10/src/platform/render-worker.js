// A render worker: holds a copy of the scene and traces the rows it is given.
import { buildBVH, lightPassBuffers, renderRows } from '../core/pathtracer.js';

let scene = null;
let bvh = null;
let guided = false;

self.onmessage = (e) => {
  const message = e.data;
  if (message.type === 'init') {
    scene = message.scene;
    guided = Boolean(message.guide);
    bvh = buildBVH(scene.positions, scene.shutter);
    self.postMessage({ type: 'ready' });
    return;
  }
  if (message.type === 'row') {
    const { y } = message;
    const data = new Float32Array(scene.width * 4);
    const depth = new Float32Array(scene.width);
    const normal = new Float32Array(scene.width * 3);
    const extra = { position: new Float32Array(scene.width * 3), uv: new Float32Array(scene.width * 2), albedo: new Float32Array(scene.width * 3), emission: new Float32Array(scene.width * 3), materialIndex: new Float32Array(scene.width), objectIndex: new Float32Array(scene.width), shadow: new Float32Array(scene.width), vector: new Float32Array(scene.width * 4), named: new Float32Array(scene.width * 3 * (scene.aovs?.length ?? 0)) };
    const light = lightPassBuffers(scene, scene.width);
    const guide = guided ? { albedo: new Float32Array(scene.width * 3), normal: new Float32Array(scene.width * 3) } : null;
    renderRows(scene, bvh, y, y + 1, data, { baseRow: y, aovs: { depth, normal, extra, guide }, light, x0: message.x0, x1: message.x1 });
    self.postMessage({ type: 'row', y, data, depth, normal, extra, light, guide }, [...(guide ? [guide.albedo.buffer, guide.normal.buffer] : []), data.buffer, depth.buffer, normal.buffer, ...Object.values(extra).map((a) => a.buffer), ...Object.values(light).map((a) => a.buffer)]);
  }
};
