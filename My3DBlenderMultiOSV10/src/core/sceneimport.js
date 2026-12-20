// The kinds of file a whole scene can come from: what each is called, which files it can need beside itself, its settings and what reads it.
import { importABCScene } from './abcscene.js';
import { importDAEScene } from './daescene.js';
import { importFBXScene } from './fbxscene.js';
import { importGLTFScene } from './gltf.js';
import { glTFCompanions, plainName, staysBelow } from './gltffile.js';
import { GLTF_IMPORT } from './gltfprops.js';
import { ABC_IMPORT, DAE_IMPORT, FBX_IMPORT, USD_IMPORT } from './sceneprops.js';
import { importUSDScene } from './usdscene.js';
import { usdCompanions } from './usdstage.js';

const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'tga', 'bmp', 'tif', 'tiff', 'exr', 'hdr', 'gif'];

/** { id, en, ko, extensions, beside (what may be chosen along with it), props, read(doc, bytes, options) → the new objects, `.left` what did not come along, companions(bytes, name) → [{ name, safe }] }. */
export const SCENE_IMPORTS = [
  { id: 'import_scene.fbx', en: 'FBX (.fbx)', ko: 'FBX (.fbx)', extensions: ['fbx'], beside: PICTURES, props: FBX_IMPORT, read: importFBXScene },
  { id: 'import_scene.gltf', en: 'glTF 2.0 (.glb, .gltf)', ko: 'glTF 2.0 (.glb, .gltf)', extensions: ['glb', 'gltf'], beside: ['bin', ...PICTURES], props: GLTF_IMPORT, read: importGLTFScene, companions: glTFCompanions },
  { id: 'wm.usd_import', en: 'Universal Scene Description (.usd, .usda, .usdc, .usdz)', ko: 'USD (.usd, .usda, .usdc, .usdz)', extensions: ['usd', 'usda', 'usdc', 'usdz'], beside: [...PICTURES, 'vdb'], props: USD_IMPORT, read: importUSDScene, companions: (bytes) => [...new Set(usdCompanions(bytes).map(plainName))].map((name) => ({ name, kind: 'layer', safe: staysBelow(name) })) },
  { id: 'wm.alembic_import', en: 'Alembic (.abc)', ko: 'Alembic (.abc)', extensions: ['abc'], props: ABC_IMPORT, read: importABCScene },
  { id: 'wm.collada_import', en: 'Collada (.dae)', ko: 'Collada (.dae)', extensions: ['dae'], beside: PICTURES, props: DAE_IMPORT, read: (doc, bytes, options) => importDAEScene(doc, new TextDecoder().decode(bytes), options) },
];
