// A tree's result as the rest of the program takes it.
import { cloneMesh, createMesh } from '../mesh.js';
import { fromAppMesh, isEmptySet, setOf, toAppMesh } from './geometry.js';
import { realizeSet } from './realize.js';
import { runTree } from './eval.js';

export function geometryOf(graph, inputMesh, ctx = {}) {
  const result = runTree(graph, setOf(fromAppMesh(inputMesh, ctx.materials)), ctx);
  const mesh = realizeSet(result.set).mesh;
  return mesh ? toAppMesh(mesh) : createMesh();
}
export { cloneMesh, isEmptySet };
