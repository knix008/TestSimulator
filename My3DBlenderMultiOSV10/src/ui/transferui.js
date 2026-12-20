// Geometry and drawings to files and back with their settings, under Blender's names.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { dataNameOf } from '../core/datablocks.js';
import { activeObject, addObject, defaultMaterial, evaluatedMesh, GEOMETRY_TYPES, getMaterial, getObject, isVisible, worldMatrix } from '../core/doc.js';
import { importFBXScene } from '../core/fbxscene.js';
import { drawingOf, drawingsOf, exportFrames, pageOf, readDrawing, writePDF, writeSVG } from '../core/gpexport.js';
import { importSTL } from '../core/io.js';
import { AXES, finishSTL, materialFiles, readMTL, readOBJ, readPLY, writeOBJ, writePLY, writeSTL } from '../core/ioopts.js';
import { register } from '../core/ops.js';
import { runText } from '../core/scriptops.js';
import { bool, choice, given, int, num } from '../core/opprops.js';
import { isTauri, invoke, saveBlobFile } from '../platform/native.js';
import { showError } from './dialogs.js';
import { t } from './i18n.js';
import { registerCollectionExport } from './collectionexport.js';
import { cameraKind, setLens } from './lens3.js';
import { registerTextFileOps } from './textfilesui.js';

const DEG = 180 / Math.PI;
/** Files chosen by the user: [{ name, path, bytes }]. */
export const pickFiles = (extensions) => new Promise((resolve, reject) => {
  if (isTauri) {
    import('@tauri-apps/plugin-dialog').then(async ({ open }) => {
      const list = await open({ multiple: true, filters: [{ name: extensions.join(', ').toUpperCase(), extensions }] });
      const out = [];
      for (const path of [list ?? []].flat()) out.push({ name: path.split(/[\\/]/).pop(), path, bytes: await readBytes(path) });
      resolve(out);
    }).catch(reject);
    return;
  }
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', multiple: true, accept: extensions.map((e) => `.${e}`).join(',') });
  input.onchange = async () => { const out = []; for (const f of input.files) out.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); resolve(out); };
  input.oncancel = () => resolve([]);
  input.click();
});
export const readBytes = async (path) => Uint8Array.from(atob(await invoke('read_base64_file', { path })), (c) => c.charCodeAt(0));
const stemOf = (name) => name.replace(/\.[^.]+$/, '');

/** Puts parts read from a file into the scene as objects with the file's turn and size; materials of the same name are taken as they are. */
export function addParts(doc, parts) {
  const made = [];
  for (const part of parts) {
    const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
    new Matrix4().copy(part.matrix).decompose(p, q, s);
    const e = new Euler().setFromQuaternion(q, 'ZYX');
    const materials = part.materials.map((m) => {
      const have = doc.materials.find((x) => x.name === m.name);
      if (have) return have.id;
      const fresh = { ...defaultMaterial(m.name), ...m, name: m.name };
      doc.materials.push(fresh);
      return fresh.id;
    });
    const round = (x) => (Math.abs(x) < 1e-9 ? 0 : x);
    made.push(addObject(doc, { type: 'MESH', name: part.name, data: part.mesh, materials, location: p.toArray().map(round), rotation: [e.x, e.y, e.z].map((x) => round(x * DEG)), scale: s.toArray() }));
  }
  if (made.length) { doc.selected = made.map((o) => o.id); doc.activeId = made.at(-1).id; doc.mode = 'OBJECT'; }
  return made;
}
/** What is to be written, as parts. */
export function partsToWrite(doc, { selected = false, modifiers = true, render = false } = {}) {
  return doc.objects.filter((o) => GEOMETRY_TYPES.has(o.type) && isVisible(doc, o) && (!selected || doc.selected.includes(o.id))).map((o) => ({
    name: o.name, dataName: dataNameOf(o), matrix: worldMatrix(doc, o), materials: (o.materials ?? []).map((id) => getMaterial(doc, id)), splines: o.type === 'CURVE' || o.type === 'SURFACE' ? o.data.splines : null,
    mesh: evaluatedMesh(doc, modifiers ? o : { ...o, modifiers: [] }, { render }),
  })).filter((x) => x.mesh?.verts.length);
}

export function registerTransferOps(app) {
  registerTextFileOps(app);
  registerCollectionExport(app);
  const base = () => app.exportTo?.name ?? stemOf(app.projectName ?? 'untitled');
  const wrong = (error) => showError(t('The file could not be used', '파일을 쓸 수 없습니다'), error?.message ?? error);
  const save = (name, data, ext) => saveBlobFile(name, new Blob([data]), [{ name: ext.toUpperCase(), extensions: [ext] }]).then((target) => { if (target) { app.log(t(`Exported ${target}`, `${target} 내보내기 완료`), 'report'); app.status(t(`Exported ${target}`, `내보내기 완료: ${target}`)); } }).catch(wrong);
  /** One file is saved as it is; several go into a folder that is chosen, or in a browser into an archive. */
  const deliver = (files, name) => { app.lastExport = files; if (app.exportTo) app.exportTo.files.push(...files); else app.deliverFiles(files, name).catch(wrong); };
  const bytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : x);
  const axes = (f, u) => [choice('forward_axis', 'Forward Axis', '앞쪽 축', f, AXES), choice('up_axis', 'Up Axis', '위쪽 축', u, AXES)];
  const size = (min = 1e-6, max = 1e6) => num('global_scale', 'Scale', '크기', 1, min, max, 0.1);
  const UNIT = bool('use_scene_unit', 'Scene Unit', '장면 단위');
  const SELECTED = bool('export_selected_objects', 'Selected Only', '선택만');
  const MODS = bool('apply_modifiers', 'Apply Modifiers', '모디파이어 적용', true);
  const TRIS = bool('export_triangulated_mesh', 'Triangulated Mesh', '삼각형으로');
  const COLORS = (key) => choice(key, 'Colors', '색', 'SRGB', ['NONE', 'SRGB', 'LINEAR']);
  const unit = (p) => (p.use_scene_unit ? app.doc.unitScale ?? app.doc.world?.unitScale ?? 1 : 1);
  const nothing = () => { app.say(t('Nothing to export', '내보낼 것이 없습니다'), true); return false; };
  const op = (id, en, ko, icon, exec, props, more = {}) => register({ id: `wm.${id}`, en, ko, icon, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  /** Runs `make` on each of the frames, and puts the frame shown back. */
  const overFrames = (from, to, make) => { const was = app.doc.frame; const out = []; try { for (let f = from; f <= to; f++) { app.setFrame(f); out.push(...make(f)); } } finally { app.setFrame(was); } return out; };

  op('obj_export', 'Export Wavefront OBJ', 'Wavefront OBJ 내보내기', 'export', (p) => {
    const name = base();
    const write = (tail = '') => {
      const parts = partsToWrite(app.doc, { selected: p.export_selected_objects, modifiers: p.apply_modifiers, render: p.export_eval_mode === 'DAG_EVAL_RENDER' });
      if (!parts.length) return [];
      const r = writeOBJ(parts, { ...p, name: `${name}${tail}` });
      return [{ name: `${name}${tail}.obj`, bytes: bytes(r.obj) }, ...(r.mtl ? [{ name: `${name}${tail}.mtl`, bytes: bytes(r.mtl) }] : [])];
    };
    const { doc } = app;
    const files = p.export_animation ? overFrames(Math.max(p.start_frame, p.start_frame < -1e8 ? doc.frameStart : -1e8), p.end_frame > 1e8 ? doc.frameEnd : p.end_frame, (f) => write(`_${String(f).padStart(4, '0')}`)) : write();
    if (!files.length) return nothing();
    deliver(files, name);
    return true;
  }, [
    SELECTED, size(0.0001, 10000), ...axes('NEGATIVE_Z', 'Y'), MODS, choice('export_eval_mode', 'Properties', '모디파이어 설정', 'DAG_EVAL_VIEWPORT', ['DAG_EVAL_RENDER', 'DAG_EVAL_VIEWPORT']),
    bool('export_uv', 'UV Coordinates', 'UV 좌표', true), bool('export_normals', 'Normals', '노멀', true), bool('export_colors', 'Colors', '색'), TRIS, bool('export_curves_as_nurbs', 'Curves as NURBS', '커브를 NURBS로'),
    bool('export_materials', 'Materials', '재질', true), bool('export_pbr_extensions', 'PBR Extensions', 'PBR 값도'), bool('export_object_groups', 'Object Groups', '오브젝트를 묶음으로'), bool('export_material_groups', 'Material Groups', '재질을 묶음으로'),
    bool('export_vertex_groups', 'Vertex Groups', '버텍스 그룹'), bool('export_smooth_groups', 'Smooth Groups', '스무스 그룹'), bool('smooth_group_bitflags', 'Smooth Group Bitflags', '스무스 그룹을 비트로'),
    bool('export_animation', 'Animation', '프레임마다 한 파일'), int('start_frame', 'Start Frame', '시작 프레임', -2147483648, -2147483648, 2147483647), int('end_frame', 'End Frame', '끝 프레임', 2147483647, -2147483648, 2147483647),
  ]);
  op('stl_export', 'Export STL', 'STL 내보내기', 'export', (p) => {
    const parts = partsToWrite(app.doc, { selected: p.export_selected_objects, modifiers: p.apply_modifiers });
    if (!parts.length) return nothing();
    const o = { ...p, unit: unit(p) };
    deliver(p.use_batch ? parts.map((x) => ({ name: `${base()}${x.name}.stl`, bytes: writeSTL([x], o) })) : [{ name: `${base()}.stl`, bytes: writeSTL(parts, o) }], base());
    return true;
  }, [bool('ascii_format', 'ASCII', 'ASCII'), bool('use_batch', 'Batch Export', '오브젝트마다 한 파일'), SELECTED, size(), UNIT, ...axes('Y', 'Z'), MODS]);
  op('ply_export', 'Export PLY', 'PLY 내보내기', 'export', (p) => {
    const parts = partsToWrite(app.doc, { selected: p.export_selected_objects, modifiers: p.apply_modifiers });
    if (!parts.length) return nothing();
    deliver([{ name: `${base()}.ply`, bytes: writePLY(parts, p) }], base());
    return true;
  }, [bool('ascii_format', 'ASCII', 'ASCII'), SELECTED, size(0.0001, 10000), ...axes('Y', 'Z'), bool('export_uv', 'UV Coordinates', 'UV 좌표', true), bool('export_normals', 'Vertex Normals', '버텍스 노멀'), COLORS('export_colors'), bool('export_attributes', 'Vertex Attributes', '버텍스 값', true), TRIS, MODS]);

  // ─────────────── reading: `files` are given by scripts and drops, and asked for otherwise
  const FILES = { name: 'files', type: 'any', def: null, hidden: true };
  const bring = (extensions, read) => (p) => {
    const use = async (list) => {
      const made = [];
      for (const file of list) { if (!extensions.includes(file.name.split('.').pop().toLowerCase())) continue; made.push(...await read(file, p, list)); app.log(t(`Imported ${file.name}`, `${file.name} 가져오기 완료`), 'report'); }
      if (!made.length) return;
      app.doc.selected = made.map((o) => o.id);
      app.doc.activeId = made.at(-1).id;
      app.doc.mode = 'OBJECT';
      app.commit(t('Import', '가져오기'));
    };
    (p.files ? Promise.resolve(p.files) : pickFiles([...extensions, ...(extensions[0] === 'obj' ? ['mtl'] : [])])).then(use).catch(wrong);
    return true;
  };
  op('obj_import', 'Import Wavefront OBJ', 'Wavefront OBJ 가져오기', 'import', bring(['obj'], async (file, p, list) => {
    const text = new TextDecoder().decode(file.bytes);
    const materials = new Map();
    for (const name of materialFiles(text)) {
      let data = list.find((x) => x.name === name.split(/[\\/]/).pop())?.bytes;
      // The file says which one it goes with: the one beside it.
      if (!data && file.path) try { data = await readBytes(file.path.replace(/[^\\/]+$/, name)); } catch { app.log(t(`${name} is not there: materials have only their names`, `${name} 파일이 없어 재질은 이름만 가져왔습니다`), 'warning'); }
      if (data) for (const [k, m] of readMTL(new TextDecoder().decode(data))) materials.set(k, m);
    }
    return addParts(app.doc, readOBJ(text, { ...p, materials, name: stemOf(file.name) }));
  }), [size(0.0001, 10000), num('clamp_size', 'Clamp Bounding Box', '최대 크기', 0, 0, 1000, 1), ...axes('NEGATIVE_Z', 'Y'), bool('use_split_objects', 'Split By Object', '오브젝트마다 나누기', true), bool('use_split_groups', 'Split By Group', '묶음마다 나누기'), bool('import_vertex_groups', 'Vertex Groups', '버텍스 그룹'), bool('validate_meshes', 'Validate Meshes', '메시 바로잡기', true), FILES]);
  op('stl_import', 'Import STL', 'STL 가져오기', 'import', bring(['stl'], (file, p) => addParts(app.doc, [finishSTL({ ...importSTL(file.bytes)[0], name: stemOf(file.name) }, file.bytes, { ...p, unit: unit(p) })])),
    [size(), UNIT, bool('use_facet_normal', 'Facet Normals', '면의 노멀 쓰기'), ...axes('Y', 'Z'), bool('use_mesh_validate', 'Validate Mesh', '메시 바로잡기', true), FILES]);
  op('ply_import', 'Import PLY', 'PLY 가져오기', 'import', bring(['ply'], (file, p) => addParts(app.doc, [readPLY(file.bytes, { ...p, unit: unit(p), name: stemOf(file.name) })])),
    [size(), UNIT, ...axes('Y', 'Z'), bool('merge_verts', 'Merge Vertices', '겹친 버텍스 합치기'), COLORS('import_colors'), bool('import_attributes', 'Vertex Attributes', '버텍스 값', true), FILES]);
  op('fbx_import', 'Import FBX', 'FBX 가져오기 (설정)', 'import', bring(['fbx'], (file, p) => fbxWith(importFBXScene(app.doc, file.bytes), p)), [
    size(), COLORS('import_colors'), bool('use_custom_normals', 'Custom Normals', '파일의 노멀', true), bool('use_custom_props', 'Custom Properties', '사용자 속성', true),
    bool('ignore_leaf_bones', 'Ignore Leaf Bones', '끝 본 빼기'), bool('validate_meshes', 'Validate Meshes', '메시 바로잡기', true), bool('use_anim', 'Animation', '애니메이션', true), num('anim_offset', 'Animation Offset', '애니메이션 시작', 1, -100000, 100000, 1), FILES,
  ]);

  // ─────────────── grease pencil
  const drawing = { poll: () => activeObject(app.doc)?.type === 'GPENCIL' || app.doc.objects.some((o) => o.type === 'GPENCIL') };
  const eyeOf = (p) => {
    const { doc } = app;
    const v = app.activeView();
    const cam = v?.api.camera();
    if (!cam) return null;
    if (p.use_clip_camera) {
      const o = getObject(doc, doc.activeCamera);
      if (o?.type === 'CAMERA') {
        const { width, height } = doc.render;
        const Kind = cameraKind(o.data);
        const c = new Kind();
        setLens(c, o.data, width, height);
        return { matrix: new Matrix4().multiplyMatrices(c.projectionMatrix, worldMatrix(doc, o).clone().invert()), width, height };
      }
    }
    const c = v.api.renderer.domElement;
    cam.updateMatrixWorld(); cam.updateProjectionMatrix?.();
    return { matrix: new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), width: c.clientWidth, height: c.clientHeight };
  };
  const pages = (p) => {
    const list = drawingsOf(app.doc, p.selected_object_type);
    const eye = eyeOf(p);
    if (!list.length || !eye) return null;
    const frames = exportFrames(app.doc, activeObject(app.doc)?.type === 'GPENCIL' ? activeObject(app.doc) : list[0], p.frame_mode);
    const was = app.doc.frame;
    try { return { eye, frames, pages: frames.map((f) => { if (f !== app.doc.frame) app.setFrame(f); return pageOf(app.doc, list, eye, { ...p, frame: f }); }) }; } finally { if (app.doc.frame !== was) app.setFrame(was); }
  };
  const GP = [bool('use_fill', 'Fill', '채우기', true), choice('selected_object_type', 'Object', '오브젝트', 'ACTIVE', ['ACTIVE', 'SELECTED', 'VISIBLE']), choice('frame_mode', 'Frames', '프레임', 'ACTIVE', ['ACTIVE', 'SELECTED', 'SCENE']), num('stroke_sample', 'Sampling', '점 간격', 0, 0, 100, 0.05), bool('use_uniform_width', 'Uniform Width', '굵기 고르게')];
  op('grease_pencil_export_svg', 'Export to SVG', 'SVG로 내보내기', 'export', (p) => {
    const r = pages(p);
    if (!r?.pages.some((page) => page.some((o) => o.layers.length))) return nothing();
    const name = base();
    deliver(r.pages.map((page, i) => ({ name: r.frames.length > 1 ? `${name}_${String(r.frames[i]).padStart(4, '0')}.svg` : `${name}.svg`, bytes: bytes(writeSVG(page, { ...r.eye, ...p, clip: p.use_clip_camera })) })), name);
    return true;
  }, [...GP, bool('use_clip_camera', 'Clip Camera', '카메라 화면만')], drawing);
  op('grease_pencil_export_pdf', 'Export to PDF', 'PDF로 내보내기', 'export', (p) => {
    const r = pages(p);
    if (!r?.pages.some((page) => page.some((o) => o.layers.length))) return nothing();
    deliver([{ name: `${base()}.pdf`, bytes: writePDF(r.pages, { ...r.eye, ...p }) }], base());
    return true;
  }, GP, drawing);
  op('grease_pencil_import_svg', 'Import SVG as Grease Pencil', 'SVG를 그리스 펜슬로 가져오기', 'import', bring(['svg'], (file, p) => {
    const name = stemOf(file.name);
    const made = drawingOf(readDrawing(new TextDecoder().decode(file.bytes), { resolution: p.resolution }), { scale: p.scale, unit: unit(p) });
    const materials = made.materials.map((m) => { const x = { ...defaultMaterial(m.name), baseColor: [...(m.gp.showStroke ? m.gp.color : m.gp.fillColor)], gp: m.gp }; app.doc.materials.push(x); return x.id; });
    return [addObject(app.doc, { type: 'GPENCIL', name, data: made.data, materials, location: [...app.doc.cursor] })];
  }), [int('resolution', 'Resolution', '곡선 나눔', 10, 1, 100), num('scale', 'Scale', '크기', 10, 1e-6, 1e6, 1), UNIT, FILES]);

  // ─────────────── the program's own scripts, run again
  register({
    id: 'script.reload', en: 'Reload Scripts', ko: '스크립트 다시 읽기', icon: 'reset', undo: false, props: [],
    exec: (c) => {
      const list = c.doc.texts.filter((x) => x.register);
      for (const x of list) c.afterScript?.(x, runText(c, x));
      app.say(list.length ? t(`${list.length} texts registered again`, `텍스트 ${list.length}개를 다시 등록했습니다`) : t('No text is set to register', '등록하도록 정한 텍스트가 없습니다'));
      return list.length ? undefined : 'CANCELLED';
    },
  });
}

/** What the settings of reading FBX do to what was read. */
export function fbxWith(made, p) {
  const roots = made.filter((o) => !made.some((x) => x.id === o.parent));
  if (p.global_scale !== 1) for (const o of roots) { o.location = o.location.map((x) => x * p.global_scale); o.scale = o.scale.map((x) => x * p.global_scale); }
  for (const o of made) {
    const { data } = o;
    if (data?.verts) {
      if (p.import_colors === 'NONE') data.colors = null;
      else if (p.import_colors === 'LINEAR' && data.colors) data.colors = data.colors.map((c) => c.map((x, i) => (i < 3 ? (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055) : x)));
      if (!p.use_custom_normals) delete data.cornerNormals;
    }
    if (!p.use_custom_props) o.customProps = {};
    if (!p.use_anim) { o.anim = null; if (data && typeof data === 'object' && 'anim' in data) data.anim = null; }
    if (p.ignore_leaf_bones && o.type === 'ARMATURE') {
      const { bones } = data;
      const parents = new Set(bones.map((b) => b.parent));
      data.bones = bones.filter((b) => parents.has(b.name) || !/(_end|End|Nub)$/.test(b.name));
    }
  }
  const shift = p.anim_offset - 1;
  if (p.use_anim && shift) {
    const seen = new Set();
    for (const a of made.flatMap((o) => [o.anim, o.data?.anim])) {
      if (!a || seen.has(a)) continue;
      seen.add(a);
      for (const keys of Object.values(a.fcurves ?? {})) for (const k of keys) { k.f += shift; for (const side of ['hl', 'hr', 'l', 'r']) if (Array.isArray(k[side])) k[side][0] += shift; }
      for (const strip of a.nla ?? []) if (Number.isFinite(strip.start)) strip.start += shift;
    }
  }
  return made;
}
