// The files a collection is written to: collection.exporters = [{ op, props, name }], the operator that writes the file, its settings and the file's name.
// Where files go is never part of it.
import { readProperties } from './blendnodes.js';
import { listOf } from './blendfile.js';
import { AXES } from './ioopts.js';
import { defaultsOf } from './ops.js';

/** The kinds in the order menus show them: the operator → what it is called, the file's ending, the name scripts give it and what that calls itself. */
export const EXPORTERS = {
  'wm.usd_export': ['USD (.usda)', 'usda', 'IO_FH_usd', 'Universal Scene Description'], 'wm.usdc_export': ['USD (.usdc)', 'usdc'], 'wm.usdz_export': ['USD (.usdz)', 'usdz'],
  'export_scene.gltf': ['glTF 2.0 (.glb)', 'glb', 'IO_FH_gltf2', 'glTF 2.0'], 'export_scene.fbx': ['FBX (.fbx)', 'fbx', 'IO_FH_fbx', 'FBX'], 'wm.obj_export': ['Wavefront (.obj)', 'obj', 'IO_FH_obj', 'Wavefront OBJ'],
  'wm.ply_export': ['PLY (.ply)', 'ply', 'IO_FH_ply', 'Stanford PLY'], 'wm.stl_export': ['STL (.stl)', 'stl', 'IO_FH_stl', 'STL'], 'wm.alembic_export': ['Alembic (.abc)', 'abc', 'IO_FH_alembic', 'Alembic'],
};
export const exporterId = (name) => (EXPORTERS[name] ? name : Object.keys(EXPORTERS).find((id) => name && EXPORTERS[id][2] === name) ?? null);
const bare = (path) => (path ?? '').split(/[\\/]/).pop().trim();
/** A path cut down to a file's name; '' where there is none. */
export const fileNameOf = (path) => bare(path).replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+$/, '');
/** The file's name without its ending; the collection's when none was given. */
export const exporterStem = (collection, e) => fileNameOf(e.name).replace(/\.(usd[acz]?|glb|gltf|fbx|obj|ply|stl|abc)$/i, '') || collection.name.replace(/[\\/<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+$/, '_');

/** Files say which of a list by its number. */
const LISTS = { forward_axis: AXES, up_axis: AXES, export_colors: ['NONE', 'SRGB', 'LINEAR'], export_eval_mode: ['DAG_EVAL_RENDER', 'DAG_EVAL_VIEWPORT'] };
/** The exporters of a collection in a .blend, those of kinds written here. */
export function readExporters(file, rec, collection) {
  const list = listOf(file, rec.sub('exporters')).flatMap((e) => {
    const told = Object.fromEntries(readProperties(file, e.get('export_properties')));
    const path = typeof told.filepath === 'string' ? told.filepath : '';
    const id = e.get('fh_idname') === 'IO_FH_usd' && /\.usd[cz]?$/i.test(path) ? (/z$/i.test(path) ? 'wm.usdz_export' : 'wm.usdc_export') : exporterId(e.get('fh_idname'));
    if (!id) return [];
    const props = {};
    for (const [key, v] of Object.entries(told)) {
      if (key === 'filepath') continue;
      if (id === 'wm.obj_export' && key === 'export_colors') props[key] = Boolean(v);
      else if (LISTS[key]) { if (LISTS[key][v]) props[key] = LISTS[key][v]; } else if (['string', 'boolean', 'number'].includes(typeof v)) props[key] = v;
    }
    return [{ op: id, props, ...(fileNameOf(path) ? { name: fileNameOf(path) } : {}) }];
  });
  if (list.length) Object.assign(collection, { exporters: list, exporter: Math.max(0, Math.min(rec.get('active_exporter_index') ?? 0, list.length - 1)) });
}
/** The settings an exporter works with: its own over the operator's. A .blend keeps switches as numbers. */
export function exporterValues(op, e) {
  const out = { ...defaultsOf(op), ...e.props };
  for (const p of op.props) if (p.type === 'bool') out[p.name] = Boolean(out[p.name]);
  return out;
}
