// Lays out a scene's triangles and their BVH for the GPU path tracer away from the window: gpupack.js packSceneForGPU.
import { packSceneForGPU } from '../ui/gpupack.js';

self.onmessage = ({ data: scene }) => {
  try {
    const pack = packSceneForGPU(scene);
    self.postMessage({ pack }, [pack.tris.buffer, pack.faces.buffer, pack.nodes.buffer, ...(pack.colors ? [pack.colors.buffer] : [])]);
  } catch (error) {
    self.postMessage({ error: error.message, unsupported: Boolean(error.unsupported) });
  }
};
