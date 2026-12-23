// Operators that need the screen or the file system: open, save, import, export, render, images.
import { activeObject, addObject, appendDocument, defaultMaterial, deserialize, evaluatedMesh, GEOMETRY_TYPES, getMaterial, isVisible, newId, serialize, worldMatrix, createDocument } from '../core/doc.js';
import { Vector3 } from 'three';
import { exportOBJ, exportPLYBinary, exportSTLBinary, importGLB, importOBJ, importPLYAny, importSTL } from '../core/io.js';
import { importSVGScene } from '../core/svg.js';
import { importABC } from '../core/alembic.js';
import { importDAE, importFBX, importUSDA } from '../core/formats.js';
import { registerSceneExports } from './collectionexport.js';
import { droppedFiles, importerOf, registerSceneImports } from './scenefilesui.js';
import { extensionOf, kindOf } from '../core/filebrowse.js';
import { newText } from '../core/textbufferops.js';
import { importBlend } from '../core/blendfile.js';
import { importBlendScene } from '../core/blendscene.js';
import { addTransformCache, getOp, register, touch } from '../core/ops.js';
import { registerStripUiOps } from './stripuiops.js';
import { isTauri, invoke, openTextFile, readTextFile, saveBlobFile, saveTextFile } from '../platform/native.js';
import { progressDialog, showError } from './dialogs.js';
import { nameOf, t } from './i18n.js';
import { writeOutputFiles } from './fileoutput.js';
import { outputSize, savedPictures } from './renderparts.js';
import { decodeImages, renderPath, renderRealtime, renderSequence, relook, resultToCanvas, resultToPng, startRealtime } from './render.js';
import { realtimeWanted } from './realtime.js';
import { registerRealtimeOps } from './realtime-ops.js';
import { registerViewPlay } from './viewplay.js';
import { realtimeSettings } from '../core/lightprobes.js';
import { wantsDenoiser } from '../core/nodes-denoise.js';
import { createVideoWriter } from './video.js';
import { findClipFiles } from './editors/clipfiles.js';
import { registerClipUiOps } from './editors/cliptrack.js';
import { BAKE_TYPES, bakeMap } from '../core/bake.js';
import { catmullClark } from '../core/modifiers.js';
import { multiresEvaluate } from '../core/remesh.js';
import { encodePNGDataUrl } from '../core/paint.js';
import { registerPhysicsFiles } from './physicsui.js';
import { connectPhysics } from './physicstools.js';
import { registerTreeUI } from './treeui.js';
import { registerNodeUI } from './nodeui.js';
import { registerImageUI } from './imageui.js';
import { dropVolumes, registerVolumeOps } from './volumeui.js';
import { registerMotionOps } from './motionui.js';
import { registerFreestyleOps } from './freestyleui.js';
import { registerAnimUi } from './animui.js';
import { registerObjectUiOps } from './objectuiops.js';
import { keepPicture } from '../core/picturefile.js';
import { askOp } from './askop.js';

const PROJECT_FILTER = [{ name: 'My3DBlender', extensions: ['my3d'] }];
const RECENT_KEY = 'my3d.recent';

let recentLimit = 10;
/** How many recent files are kept and shown. */
export const setRecentLimit = (n) => { recentLimit = Math.max(1, Math.round(Number(n) || 10)); };
export function recentFiles() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]').slice(0, recentLimit); } catch { return []; }
}
export function setRecentFiles(list) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private window */ }
}
function rememberRecent(path) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...recentFiles().filter((p) => p !== path)].slice(0, recentLimit))); } catch { /* private window */ }
}

export async function loadProjectText(app, pathOrFile) {
  try {
    const file = typeof pathOrFile === 'string' ? await readTextFile(pathOrFile) : pathOrFile;
    app.replaceDocument(file.text, true);
    app.projectPath = isTauri ? file.path : null;
    app.projectName = file.name;
    if (isTauri) rememberRecent(file.path);
    app.images = await decodeImages(app.doc);
    app.fileSaved();
    app.log(t(`Opened ${file.name}`, `${file.name} 열기 완료`), 'report');
    return true;
  } catch (error) {
    showError(t('Could not open the file', '파일을 열 수 없습니다'), error?.message ?? error);
    return false;
  }
}

/** World-space copies of the meshes to export: selected ones if there are any, otherwise all that are visible. */
function exportList(app, onlySelected = false) {
  const doc = app.doc;
  const source = doc.objects.filter((o) => GEOMETRY_TYPES.has(o.type) && isVisible(doc, o) && (!onlySelected || doc.selected.includes(o.id)));
  const q = new Vector3();
  return source.map((o) => {
    const m = worldMatrix(doc, o);
    const mesh = evaluatedMesh(doc, o, { render: true });
    return { name: o.name, material: getMaterial(doc, o.materials[0]), mesh: { ...mesh, verts: mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; }) } };
  }).filter((x) => x.mesh.verts.length);
}

/** Puts imported objects into the scene; each is selected. */
/** What an import could not bring along is said, not hidden. */
function reportLeftOut(app, made) {
  if (!made.left?.length) return;
  const text = t(`Left out: ${made.left.join('; ')}`, `가져오지 못한 것: ${made.left.join('; ')}`);
  app.log(text, 'warning');
  app.status(text, true);
}

function addImported(app, objects) {
  const doc = app.doc;
  const ids = [];
  for (const { name, mesh, material } of objects) {
    let materials = [];
    if (material) {
      const m = { ...defaultMaterial(material.name ?? 'Material'), baseColor: material.baseColor, metallic: material.metallic ?? 0, roughness: material.roughness ?? 0.5 };
      doc.materials.push(m);
      materials = [m.id];
    }
    const obj = addObject(doc, { type: 'MESH', name: name || 'Imported', data: mesh, materials });
    ids.push(obj.id);
  }
  doc.selected = ids;
  doc.activeId = ids.at(-1) ?? doc.activeId;
  doc.mode = 'OBJECT';
  app.commit(t('Import', '가져오기'));
}

const pickBinary = (extensions) => new Promise((resolve, reject) => {
  if (isTauri) {
    import('@tauri-apps/plugin-dialog').then(async ({ open }) => {
      const path = await open({ multiple: false, filters: [{ name: extensions.join(', ').toUpperCase(), extensions }] });
      if (!path) { resolve(null); return; }
      const base64 = await invoke('read_base64_file', { path });
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      resolve({ name: path.split(/[\\/]/).pop(), path, bytes });
    }).catch(reject);
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = extensions.map((e) => `.${e}`).join(',');
  input.onchange = async () => {
    const file = input.files?.[0];
    resolve(file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null);
  };
  input.oncancel = () => resolve(null);
  input.click();
});

/** Reads geometry from file bytes, by extension. */
export function parseGeometry(name, bytes) {
  const ext = name.split('.').pop().toLowerCase();
  const text = () => new TextDecoder().decode(bytes);
  if (ext === 'obj') return importOBJ(text());
  // These name nothing themselves: called after the file.
  if (ext === 'stl' || ext === 'ply') return (ext === 'stl' ? importSTL : importPLYAny)(bytes).map((x) => ({ ...x, name: name.split(/[\\/]/).pop().replace(/\.[^.]+$/, '') || x.name }));
  if (ext === 'glb') return importGLB(bytes);
  if (ext === 'fbx') return importFBX(bytes);
  if (ext === 'dae') return importDAE(text());
  if (ext === 'abc') return importABC(bytes);
  if (ext === 'usda' || ext === 'usd' || ext === 'usdc' || ext === 'usdz') return importUSDA(bytes);
  if (ext === 'blend') return importBlend(bytes);
  throw new Error(`Unsupported file type: .${ext}`);
}

function exportOp(id, en, ko, ext, make) {
  register({
    id, en, ko, icon: 'export', undo: false,
    exec: (ctx, p) => {
      const app = ctx.app;
      const list = exportList(app, p.selected);
      if (!list.length) { app.status(t('Nothing to export', '내보낼 것이 없습니다'), true); return 'CANCELLED'; }
      app.exportSelectedOnly = Boolean(p.selected);
      const data = make(list, app);
      const blob = new Blob([data]);
      saveBlobFile(`${baseName(app)}.${ext}`, blob, [{ name: ext.toUpperCase(), extensions: [ext] }])
        .then((target) => { if (target) { app.log(t(`Exported ${target}`, `${target} 내보내기 완료`), 'report'); app.status(t(`Exported ${target}`, `내보내기 완료: ${target}`)); } })
        .catch((error) => showError(t('Could not export', '내보낼 수 없습니다'), error?.message ?? error));
      return undefined;
    },
    props: [{ name: 'selected', en: 'Selected Only', ko: '선택만', type: 'bool', def: false }],
  });
}
const baseName = (app) => (app.projectName ?? 'untitled').replace(/\.[^.]+$/, '');

/** A .blend file or a single mesh (OBJ, STL, PLY) brought into the scene: { name, path, bytes }. */
async function importPicked(app, file) {
  if (/\.blend$/i.test(file.name)) {
    // A whole scene: hierarchy, materials and textures, skins and animation.
    const made = importBlendScene(app.doc, file.bytes);
    reportLeftOut(app, made);
    app.doc.selected = made.map((o) => o.id);
    app.doc.activeId = made.at(-1)?.id ?? app.doc.activeId;
    app.doc.mode = 'OBJECT';
    app.images = await decodeImages(app.doc, app.images);
    app.commit(t('Import', '가져오기'));
    await findClipFiles(app, made.clips ?? [], file.path);
  } else addImported(app, parseGeometry(file.name, file.bytes));
  app.log(t(`Imported ${file.name}`, `${file.name} 가져오기 완료`), 'report');
}

function importOp(id, en, ko, extensions) {
  register({
    id, en, ko, icon: 'import', undo: false,
    exec: (ctx) => {
      const app = ctx.app;
      pickBinary(extensions).then(async (file) => {
        if (file) await importPicked(app, file);
      }).catch((error) => showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error));
    },
  });
}

export function registerUiOps(app) {
  const { ctx } = app;
  ctx.app = app;
  Object.defineProperty(ctx, 'app', { enumerable: false, value: app });

  app.saveProject = async (forceDialog = false) => {
    try {
      const name = app.projectName ?? `${t('untitled', '제목없음')}.my3d`;
      await app.beforeSave?.();
      if (!forceDialog) await app.saveCaches?.(app.projectPath);
      const target = await saveTextFile(name, app.fileText(), PROJECT_FILTER, forceDialog ? null : app.projectPath);
      if (!target) return false;
      const written = await app.saveCaches?.(target);
      if (app.afterSave?.(app.projectPath, target) || written) await saveTextFile(name, app.textAt(target), PROJECT_FILTER, target);
      app.projectName = target.split(/[\\/]/).pop();
      if (isTauri) { app.projectPath = target; rememberRecent(target); }
      app.fileSaved();
      app.status(t(`Saved ${app.projectName}`, `${app.projectName} 저장 완료`));
      app.log(t(`Saved ${target}`, `${target} 저장 완료`), 'report');
      return true;
    } catch (error) {
      showError(t('Could not save', '저장할 수 없습니다'), error?.message ?? error);
      return false;
    }
  };

  const confirmDiscard = async () => {
    if (!app.isDirty()) return true;
    const answer = await app.ask({
      title: t('Save changes?', '변경 내용을 저장할까요?'),
      message: t('This project has unsaved changes.', '저장하지 않은 변경 내용이 있습니다.'),
      buttons: [['save', t('Save', '저장'), true], ['discard', t("Don't Save", '저장 안 함')], ['cancel', t('Cancel', '취소')]],
    });
    if (answer === 'save') return app.saveProject();
    return answer === 'discard';
  };

  /**
   * A file chosen in the built-in file browser: { name, path, bytes(), text() }. A project opens (after asking about unsaved changes), a scene or
   * mesh is imported, a picture becomes an image, a script or text a text block. Returns whether it was taken.
   */
  app.openBrowsedFile = async (file) => {
    const kind = kindOf({ name: file.name, dir: false });
    try {
      if (kind === 'project') {
        if (!(await confirmDiscard())) return false;
        return await loadProjectText(app, { name: file.name, path: file.path, text: await file.text() });
      }
      if (kind === 'blend' || ['obj', 'stl', 'ply'].includes(extensionOf(file.name))) { await importPicked(app, { name: file.name, path: file.path, bytes: await file.bytes() }); return true; }
      if (importerOf(file.name)) { await app.importScenes([{ name: file.name, path: file.path, bytes: await file.bytes() }]); return true; }
      if (kind === 'image') { const made = await app.imageFiles.add([{ name: file.name, path: file.path, bytes: await file.bytes() }]); app.commit(t('Open Image', '이미지 열기')); return Boolean(made); }
      if (kind === 'text') { newText(app.doc, { name: file.name, body: await file.text(), path: file.path ?? '' }); app.commit(t('Open Text', '텍스트 열기')); app.log(t(`Opened ${file.name} as a text`, `${file.name}을(를) 텍스트로 열기 완료`), 'report'); return true; }
      app.status(t(`${file.name} is not a kind of file this program opens`, `${file.name}은(는) 이 프로그램이 여는 파일이 아닙니다`), true);
      return false;
    } catch (error) {
      showError(t('Could not open the file', '파일을 열 수 없습니다'), error?.message ?? error);
      return false;
    }
  };

  register({
    id: 'wm.new', en: 'New', ko: '새로 만들기', icon: 'new', key: 'Ctrl+N', undo: false,
    exec: () => {
      confirmDiscard().then((go) => {
        if (!go) return;
        app.replaceDocument(app.startupText(), true);
        app.projectPath = null;
        app.projectName = null;
        app.fileSaved();
      });
    },
  });
  register({
    id: 'wm.save_homefile', en: 'Save Startup File', ko: '시작 장면으로 저장', icon: 'save', undo: false,
    exec: () => { if (app.setStartup(serialize(app.doc))) app.status(t('New files now start from this scene', '이제 새 파일이 이 장면으로 시작합니다')); },
  });
  register({
    id: 'wm.read_factory_settings', en: 'Load Factory Startup', ko: '기본 시작 장면으로 되돌리기', icon: 'home', undo: false, poll: () => app.hasStartup(),
    exec: () => { app.setStartup(null); app.status(t('New files start from the factory scene again', '새 파일이 다시 기본 장면으로 시작합니다')); },
  });
  register({ id: 'wm.new_empty', en: 'New (Empty Scene)', ko: '새로 만들기 (빈 장면)', icon: 'new', undo: false,
    exec: () => {
      confirmDiscard().then((go) => {
        if (!go) return;
        app.replaceDocument(serialize(createDocument()), true);
        app.projectPath = null;
        app.projectName = null;
        app.fileSaved();
      });
    } });
  register({
    id: 'wm.open', en: 'Open...', ko: '열기...', icon: 'open', key: 'Ctrl+O', undo: false,
    exec: (ctx, props = {}) => {
      confirmDiscard().then(async (go) => {
        if (!go) return;
        const file = await openTextFile(PROJECT_FILTER, props.folder || null);
        if (file) await loadProjectText(app, file);
      });
    },
  });
  register({ id: 'wm.save', en: 'Save', ko: '저장', icon: 'save', key: 'Ctrl+S', undo: false, exec: () => { app.saveProject(); } });
  register({ id: 'wm.save_as', en: 'Save As...', ko: '다른 이름으로 저장...', icon: 'save', key: 'Ctrl+Shift+S', undo: false, exec: () => { app.saveProject(true); } });
  register({ id: 'wm.revert', en: 'Revert', ko: '되돌리기', icon: 'undo', undo: false, poll: () => Boolean(app.projectPath), exec: () => { loadProjectText(app, app.projectPath); } });

  importOp('import_scene.obj', 'Wavefront (.obj)', 'Wavefront (.obj)', ['obj']);
  importOp('import_mesh.stl', 'Stl (.stl)', 'Stl (.stl)', ['stl']);
  importOp('import_mesh.ply', 'Stanford PLY (.ply)', 'Stanford PLY (.ply)', ['ply']);
  registerSceneImports(app, { reportLeftOut, decodeImages });
  register({
    id: 'font.open', en: 'Load Font File', ko: '글꼴 파일 열기', undo: false,
    exec: () => {
      (async () => {
        const picked = await pickBinary(['ttf', 'otf', 'ttc']);
        if (!picked) return;
        const name = picked.name.replace(/\.[^.]+$/, '');
        app.loadFontFile(name, picked.bytes);
        const obj = activeObject(app.doc);
        if (obj?.type === 'TEXT') { obj.data.font = name; app.commit(t('Font', '글꼴')); }
      })().catch((error) => showError(t('Could not read the font', '글꼴을 읽을 수 없습니다'), error?.message ?? error));
    },
  });
  importOp('import_scene.blend', 'Blender file (.blend)', 'Blender 파일 (.blend)', ['blend']);
  register({
    id: 'wm.append', en: 'Append...', ko: '추가 (Append)...', icon: 'import', undo: false,
    exec: () => {
      pickBinary(['my3d', 'blend']).then((file) => {
        if (!file) return;
        app.appendFile(file.name, file.bytes, file.path);
      }).catch((error) => showError(t('Could not append the file', '파일을 추가할 수 없습니다'), error?.message ?? error));
    },
  });
  /** Puts what a project file holds into this one. */
  app.appendFile = async (name, bytes, path = null) => {
        const file = { name, bytes };
        const stem = file.name.replace(/\.[^.]+$/, '');
        const doc = app.doc;
        if (file.name.toLowerCase().endsWith('.blend')) {
          const made = importBlendScene(doc, file.bytes);
          doc.selected = made.map((o) => o.id);
          doc.activeId = made.at(-1)?.id ?? doc.activeId;
          doc.mode = 'OBJECT';
          app.commit(t('Append', '추가'));
          decodeImages(doc, app.images).then(() => app.invalidate());
          reportLeftOut(app, made);
          findClipFiles(app, made.clips ?? [], path).catch((error) => app.log(String(error?.message ?? error), 'warning'));
        } else {
          const other = deserialize(new TextDecoder().decode(file.bytes));
          const baked = other.simCaches ?? [];
          if (path) for (const r of baked) if (r.directory?.startsWith('//')) r.directory = path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1) + r.directory.slice(2);
          const added = appendDocument(doc, other, { name: stem, placed: (remap) => app.takeStored(doc, baked, (id) => remap.get(id)) });
          doc.selected = added.map((o) => o.id);
          doc.activeId = added.at(-1)?.id ?? doc.activeId;
          doc.mode = 'OBJECT';
          app.commit(t('Append', '추가'));
          decodeImages(doc, app.images).then(() => app.invalidate());
        }
        app.log(t(`Appended ${file.name}`, `${file.name} 추가 완료`), 'report');
  };
  registerPhysicsFiles(app);
  connectPhysics(app);
  registerVolumeOps(app);
  registerTreeUI(app);
  registerNodeUI(app);
  registerImageUI(app);
  registerMotionOps();
  registerFreestyleOps(app, { save: saveBlobFile, fail: showError });
  registerAnimUi(app, { fail: (title) => (error) => showError(title, error?.message ?? error) });
  const addSVG = (text, name) => {
    const made = importSVGScene(app.doc, text, { name });
    if (!made.length) { app.status(t('No shapes in this SVG', '이 SVG에는 도형이 없습니다'), true); return; }
    app.doc.selected = made.map((o) => o.id);
    app.doc.activeId = made[made.length - 1].id;
    app.commit(t('Import SVG', 'SVG 가져오기'));
  };
  register({
    id: 'import_curve.svg', en: 'Scalable Vector Graphics (.svg)', ko: 'SVG (.svg)', icon: 'import', undo: false,
    exec: () => {
      pickBinary(['svg']).then((file) => { if (file) addSVG(new TextDecoder().decode(file.bytes), file.name); }).catch((error) => showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error));
    },
  });
  exportOp('export_scene.obj', 'Wavefront (.obj)', 'Wavefront (.obj)', 'obj', (list) => exportOBJ(list));
  exportOp('export_mesh.stl', 'Stl (.stl)', 'Stl (.stl)', 'stl', (list) => exportSTLBinary(list));
  exportOp('export_mesh.ply', 'Stanford PLY (.ply)', 'Stanford PLY (.ply)', 'ply', (list) => exportPLYBinary(list));
  registerSceneExports(app);

  // Drop a file on the window: a project opens, geometry is imported.
  app.importDropped = async (file, all = [file]) => {
    try {
      const ext = file.name.split('.').pop().toLowerCase();
      if (ext === 'vdb') { await dropVolumes(app, all.filter((f) => /\.vdb$/i.test(f.name))); return; }
      if (ext === 'my3d') { await loadProjectText(app, { name: file.name, path: file.name, text: await file.text() }); return; }
      if (ext === 'svg') { addSVG(await file.text(), file.name); return; }
      // A scene, with the files dropped beside it.
      if (all.some((f) => importerOf(f.name))) { await app.importScenes(await droppedFiles(all)); return; }
      if (['py', 'js', 'txt', 'osl', 'glsl', 'json', 'md', 'csv'].includes(ext)) { const text = app.addTextFile({ name: file.name, text: await file.text() }, true); app.status(t(`${text.name} is in the Text Editor`, `${text.name} 을(를) 텍스트 에디터에 넣었습니다`)); return; }
      addImported(app, parseGeometry(file.name, new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error);
    }
  };

  // ── Render
  let running = null;
  const startRender = async () => {
    if (running) return;
    const doc = app.doc;
    app.images = await decodeImages(doc, app.images);
    if (app.sequenceOutput.inUse()) { running = { cancel() {} }; await app.sequenceOutput.render().finally(() => { running = null; }); return; }
    if (doc.render.engine === 'REALTIME' && !realtimeWanted(doc, { rendering: true }) && !(doc.compositorEnabled && wantsDenoiser(doc.compositor))) {
      app.renderResult = renderRealtime(doc, app.images);
      app.lastRenderSeconds = 0;
      app.invalidate();
      await writeOutputFiles(app, app.renderResult, doc.frame);
      app.status(t('Render finished', '렌더 완료'));
      await app.showRender?.();
      return;
    }
    const started = performance.now();
    const dialog = progressDialog(t('Rendering', '렌더링'), () => running?.cancel());
    const realtime = doc.render.engine === 'REALTIME';
    running = (realtime ? startRealtime : renderPath)(doc, app.images, {
      onProgress: (fraction, partial) => {
        dialog.set(fraction, `${partial?.denoising ? `${t('Denoising', '디노이즈')} ` : ''}${Math.round(fraction * 100)} %`);
        if (partial?.width > 1) {
          app.renderResult = { width: partial.width, height: partial.height, display: partial.display, partial: performance.now() };
          for (const editor of app.editorsOf('image')) editor.update?.();
        }
      },
    });
    try {
      app.renderResult = await running.promise;
      app.lastRenderSeconds = (performance.now() - started) / 1000;
      await writeOutputFiles(app, app.renderResult, doc.frame);
      if (app.renderResult.notice) app.log(app.renderResult.notice, 'warning');
      if (app.renderResult.warning) app.log(t(`The neural denoiser could not run, so edges were only smoothed: ${app.renderResult.warning}`, `신경망 디노이저를 쓸 수 없어 부드럽게만 처리했습니다: ${app.renderResult.warning}`), 'warning');
      app.status(t(`Render finished in ${app.lastRenderSeconds.toFixed(1)} s`, `렌더 완료: ${app.lastRenderSeconds.toFixed(1)}초`));
      app.log(`render.render: ${app.renderResult.width}x${app.renderResult.height}, ${realtime ? realtimeSettings(doc).samples : doc.render.samples} samples, ${app.lastRenderSeconds.toFixed(1)} s`, 'report');
      dialog.close();
      await app.showRender?.();
    } catch (error) {
      if (error.cancelled) app.status(t('Render cancelled', '렌더 취소됨'));
      else showError(t('The render failed', '렌더에 실패했습니다'), error?.message ?? error);
    } finally {
      running = null;
      dialog.close();
      app.invalidate();
    }
  };
  register({ id: 'render.render', en: 'Render Image', ko: '이미지 렌더', icon: 'render', key: 'F12', undo: false, exec: () => { startRender(); } });
  registerRealtimeOps(app);
  registerViewPlay(app);
  app.startRender = startRender;
  app.isRendering = () => Boolean(running);

  register({
    id: 'render.animation', en: 'Render Animation', ko: '애니메이션 렌더', icon: 'play', key: 'Ctrl+F12', undo: false,
    exec: () => {
      (async () => {
        app.images = await decodeImages(app.doc, app.images);
        let cancelled = false;
        const dialog = progressDialog(t('Rendering animation', '애니메이션 렌더링'), () => { cancelled = true; });
        const saves = [];
        app.keepFrames();
        const format = app.doc.render.movieFormat ?? 'PNG';
        let writer = null;
        // One film for each view that is saved on its own.
        const writers = {};
        let beat = 0;
        try {
          if (format !== 'PNG') {
            const r = app.doc.render;
            const scale = (r.percent ?? 100) / 100;
            const [w, high] = app.sequenceOutput.inUse() ? [Math.round(r.width * scale), Math.round(r.height * scale)] : outputSize(app.doc);
            writer = { for: (suffix) => (writers[suffix] ??= createVideoWriter({ width: Math.max(2, w), height: Math.max(2, high), fps: app.doc.fps || 24, format })) };
          }
          let noted = null;
          const finished = await (app.sequenceOutput.inUse() ? app.sequenceOutput.animation : renderSequence)(app.doc, app.images, {
            isCancelled: () => cancelled,
            onProgress: (fraction, frame) => dialog.set(fraction, t(`Frame ${frame}`, `프레임 ${frame}`)),
            onFrame: async (frame, result) => {
              // The same reason holds for most frames: said once.
              if (result.notice && result.notice !== noted) app.log(noted = result.notice, 'warning');
              app.renderResult = result;
              app.invalidate();
              await app.keepFrame(frame, result);
              await writeOutputFiles(app, result, frame);
              for (const { suffix, result: picture } of savedPictures(app.doc, result, writer ? beat++ : null)) {
                if (writer) { await (await writer.for(suffix)).add(await resultToCanvas(picture)); continue; }
                const blob = await resultToPng(picture);
                const name = `${baseName(app)}_${String(frame).padStart(4, '0')}${suffix}.png`;
                // The web build downloads each frame; the desktop asks for the first one's folder through the normal dialog.
                saves.push(saveBlobFile(name, blob, [{ name: 'PNG', extensions: ['png'] }]));
                await saves.at(-1);
              }
            },
          });
          if (writer && finished) {
            dialog.set(1, t('Writing the video file', '영상 파일 쓰는 중'));
            for (const [suffix, made] of Object.entries(writers)) {
              const video = await (await made).finish(app.doc.render.useSequencer && (app.doc.frameStep ?? 1) <= 1 ? await app.sequenceOutput.sound('SCENE') : null);
              if (video.fellBack) app.log(t(`MP4 could not be made, so this is AVI with JPEG pictures. ${video.problems.join('; ') || 'There is no video encoder here.'}`, `MP4를 만들 수 없어 JPEG AVI로 저장합니다. ${video.problems.join('; ') || '이 환경에는 영상 인코더가 없습니다.'}`), 'warning');
              await saveBlobFile(`${baseName(app)}${suffix}.${video.extension}`, video.blob, [{ name: video.extension.toUpperCase(), extensions: [video.extension] }]);
            }
          }
          app.status(finished ? t('Animation rendered', '애니메이션 렌더 완료') : t('Render cancelled', '렌더 취소됨'));
        } catch (error) {
          showError(t('The render failed', '렌더에 실패했습니다'), error?.message ?? error);
        } finally {
          dialog.close();
          app.invalidate();
        }
      })();
    },
  });
  register({
    id: 'object.bake', en: 'Bake', ko: '베이크', icon: 'render', poll: () => activeObject(app.doc)?.type === 'MESH',
    props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'DIFFUSE', options: BAKE_TYPES }, { name: 'size', en: 'Size', ko: '크기', type: 'int', def: 512, min: 8, max: 8192 }, { name: 'fromMultires', en: 'From Multiresolution', ko: '멀티레졸루션에서', type: 'bool', def: false }, { name: 'distance', en: 'Distance', ko: '거리', type: 'number', def: 0.5, min: 0.001, step: 0.05 }],
    exec: (_, p) => {
      (async () => {
        const doc = app.doc;
        const obj = activeObject(doc);
        app.images = await decodeImages(doc, app.images);
        try {
          let high = null;
          let low = null;
          if (p.fromMultires) {
            const mod = obj.modifiers.find((m) => m.type === 'MULTIRES');
            if (!mod) throw new Error(t('This object has no Multiresolution modifier', '이 오브젝트에는 멀티레졸루션 모디파이어가 없습니다'));
            // The detailed surface against the base mesh, whose UVs the picture uses.
            high = multiresEvaluate(obj.data, { ...mod, levels: mod.total ?? mod.levels }, catmullClark);
            low = obj.data;
          }
          const picture = bakeMap(doc, obj, { type: p.type, width: p.size, height: p.size, images: app.images, high, mesh: low, distance: p.distance });
          const image = { id: `img_bake_${Date.now().toString(36)}`, name: `${obj.name}_${p.type}`, dataUrl: encodePNGDataUrl(picture) };
          doc.images.push(image);
          app.images = await decodeImages(doc, app.images);
          app.commit(t('Bake', '베이크'));
          app.status(t(`Baked ${image.name}`, `${image.name} 베이크 완료`));
        } catch (error) {
          showError(t('The bake failed', '베이크에 실패했습니다'), error?.message ?? error);
        }
      })();
    },
  });
  register({
    id: 'render.save_image', en: 'Save Render...', ko: '렌더 저장...', icon: 'save', undo: false, poll: () => Boolean(app.renderResult?.linear),
    exec: () => {
      for (const one of app.renderResult.views?.map((v) => v.result) ?? [app.renderResult]) relook(app.doc, one);
      const each = savedPictures(app.doc, app.renderResult);
      each.reduce((before, { suffix, result }) => before.then(() => resultToPng(result)).then((blob) => saveBlobFile(`${baseName(app)}${suffix}.png`, blob, [{ name: 'PNG', extensions: ['png'] }])), Promise.resolve())
        .then((target) => { if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`)); })
        .catch((error) => showError(t('Could not save', '저장할 수 없습니다'), error?.message ?? error));
    },
  });
  // ── Sequencer and clips
  registerStripUiOps(app, register);
  const asDataUrl = (file, type) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(new Blob([file.bytes], { type })); });
  register({
    id: 'cachefile.open', en: 'Open Cache File...', ko: '캐시 파일 열기...', icon: 'open', undo: false,
    exec: () => {
      pickBinary(['abc']).then((file) => {
        if (!file) return;
        app.addCacheFile(file.name, file.bytes);
      }).catch((error) => showError(t('Could not open the cache file', '캐시 파일을 열 수 없습니다'), error?.message ?? error));
    },
  });
  app.addCacheFile = (name, bytes) => {
    const cache = addTransformCache(app.doc, name, bytes);
    app.commit(t('Open Cache File', '캐시 파일 열기'));
    return cache;
  };
  register({
    id: 'clip.open', en: 'Open Clip...', ko: '클립 열기...', icon: 'open', undo: false,
    exec: () => {
      pickBinary(['mp4', 'webm', 'mov', 'mkv', 'png', 'jpg', 'jpeg', 'exr', 'hdr', 'tif', 'tiff', 'tga']).then(async (file) => {
        if (!file) return;
        await app.addClipFile(file.name, file.bytes);
      }).catch((error) => showError(t('Could not open the clip', '클립을 열 수 없습니다'), error?.message ?? error));
    },
  });
  registerClipUiOps(app, register);
  registerObjectUiOps(app, register);
  /** Adds a clip from bytes: a video, or one picture as a one-frame clip (clip.open_sequence takes a run of them). */
  app.addClipFile = async (name, bytes) => {
    const ext = name.split('.').pop().toLowerCase();
    const doc = app.doc;
    doc.clips ??= [];
    if (['png', 'jpg', 'jpeg', 'exr', 'hdr', 'tif', 'tiff', 'tga'].includes(ext)) {
      const frame = keepPicture(bytes);
      const image = new Image();
      image.src = frame.dataUrl;
      await image.decode();
      const clip = { id: newId('clip'), name, kind: 'IMAGES', frames: [{ name, ...frame }], width: image.naturalWidth, height: image.naturalHeight, fps: doc.fps, start: 1, tracks: [] };
      doc.clips.push(clip); doc.activeClip = clip.id;
      app.commit(t('Open Clip', '클립 열기'));
      return clip;
    }
    const dataUrl = await asDataUrl({ bytes }, `video/${ext === 'mov' ? 'quicktime' : ext === 'mkv' ? 'x-matroska' : ext}`);
    const video = document.createElement('video');
    video.src = dataUrl;
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error('This video format cannot be read here.')); });
    const fps = doc.fps || 24;
    const clip = { id: newId('clip'), name, kind: 'VIDEO', dataUrl, width: video.videoWidth, height: video.videoHeight, fps, length: Math.max(1, Math.floor(video.duration * fps)), start: 1, tracks: [] };
    doc.clips.push(clip); doc.activeClip = clip.id;
    app.commit(t('Open Clip', '클립 열기'));
    return clip;
  };
  register({
    id: 'wm.addon_install', en: 'Install Add-on...', ko: '애드온 설치...', icon: 'import', undo: false,
    exec: () => {
      pickBinary(['py', 'js']).then((file) => {
        if (!file) return;
        app.installAddon(file.name, new TextDecoder().decode(file.bytes));
      }).catch((error) => showError(t('Could not install the add-on', '애드온을 설치할 수 없습니다'), error?.message ?? error));
    },
  });
  const openImage = (then) => pickBinary(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'exr', 'hdr', 'tif', 'tiff', 'tga']).then(async (file) => {
    if (!file) return;
    const image = { id: newId('img'), name: file.name, ...keepPicture(file.bytes) };
    app.doc.images.push(image);
    app.images = await decodeImages(app.doc, app.images);
    then(image);
  }).catch((error) => showError(t('Could not open the image', '이미지를 열 수 없습니다'), error?.message ?? error));
  register({
    id: 'view3d.background_image_open', en: 'Open Background Picture...', ko: '배경 이미지 열기...', icon: 'open', undo: false,
    poll: (ctx) => activeObject(ctx.doc)?.type === 'CAMERA' || Boolean(ctx.doc.activeCamera),
    exec: () => { openImage((image) => app.op('view3d.background_image_add', { of: image.id })); },
  });
  void touch; void activeObject;
}

export function fileMenuItems(app) {
  const entry = (id, props, label) => {
    const op = getOp(id);
    return { label: label ?? nameOf(op), icon: op.icon, shortcut: op.key, op: id, testid: `op-${id}`, disabled: !app.canRun(id), onClick: () => app.op(id, props ?? {}) };
  };
  const ask = (id, label) => ({ ...entry(id, {}, label), onClick: () => askOp(app, id, { width: 400, height: 460 }) });
  const recent = isTauri ? recentFiles() : [];
  return [
    entry('wm.new'), app.fileRows.templates(), entry('wm.new_empty'), entry('wm.open'),
    { label: t('Open Recent', '최근 파일'), icon: 'clock', disabled: !recent.length, items: [...recent.map((p) => ({ label: p, icon: 'ed-view3d', onClick: () => loadProjectText(app, p) })), ...app.fileRows.recent()] },
    entry('wm.revert'), app.fileRows.recover(),
    null,
    entry('wm.save'), entry('wm.save_as'), ...app.fileRows.save(),
    null,
    { ...entry('wm.print'), testid: 'menu-print' },
    null,
    entry('wm.link'), entry('wm.append'), ...(app.doc.libraries?.length ? [entry('wm.lib_reload', {}, t('Reload Libraries', '라이브러리 다시 읽기'))] : []), app.fileRows.external(),
    { label: t('Startup Scene', '시작 장면'), icon: 'home', testid: 'menu-startup', items: [entry('wm.save_homefile'), entry('wm.read_factory_settings')] },
    { label: t('Samples...', '샘플...'), icon: 'open', testid: 'menu-samples', onClick: () => app.openSamples() },
    { label: t('Import', '가져오기'), icon: 'import', testid: 'menu-import', items: [entry('import_scene.blend'), ask('import_scene.fbx'), ask('import_scene.gltf'), ask('wm.usd_import'), ask('wm.alembic_import'), ask('wm.collada_import'), entry('import_anim.bvh'), ask('wm.obj_import', 'Wavefront (.obj)'), ask('wm.stl_import', 'STL (.stl)'), ask('wm.ply_import', 'PLY (.ply)'), ask('wm.fbx_import', t('FBX with Settings (.fbx)...', 'FBX, 설정하며 (.fbx)...')), entry('import_curve.svg'), ask('wm.grease_pencil_import_svg'), entry('object.volume_import')] },
    { label: t('Export', '내보내기'), icon: 'export', testid: 'menu-export', items: [ask('export_scene.fbx'), ask('export_scene.gltf'), ask('wm.usd_export'), ask('wm.usdc_export'), ask('wm.usdz_export'), ask('wm.alembic_export'), ask('wm.collada_export'), entry('export_anim.bvh'), ask('wm.obj_export', 'Wavefront (.obj)'), ask('wm.stl_export', 'STL (.stl)'), ask('wm.ply_export', 'PLY (.ply)'), ...(app.canRun('wm.grease_pencil_export_svg') ? [ask('wm.grease_pencil_export_svg'), ask('wm.grease_pencil_export_pdf')] : []), entry('object.volume_export'), entry('render.freestyle_svg'), ...(app.canRun('wm.collection_export_all') ? [entry('wm.collection_export_all')] : [])] },
    null,
    { label: t('Quit', '끝내기'), icon: 'power', testid: 'menu-quit', shortcut: 'Ctrl+Q', onClick: () => app.op('wm.quit_blender') },
  ];
}
