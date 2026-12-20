// glTF 2.0 as a scene, in both directions: gltfread.js reads, gltfwrite.js writes. (io.js keeps the plain list of world-space meshes that the simple paths use.)
export { importGLTFScene } from './gltfread.js';
export { WRITE_DEFAULTS, exportGLTFScene } from './gltfwrite.js';
