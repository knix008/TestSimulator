// Whole scenes from files: glTF, USD, Alembic, Collada and FBX with their settings. A file can need others (data, pictures, layers): those chosen or dropped with it are taken,
// and on the desktop the ones that stand beside it in its own folder. Nothing a file or a script names outside of that is ever opened: a path in a script only says what to ask for.
import { SCENE_IMPORTS } from '../core/sceneimport.js';
import { defaultsOf, getOp, register } from '../core/ops.js';
import { given } from '../core/opprops.js';
import { isTauri, saveBlobFile } from '../platform/native.js';
import { showError } from './dialogs.js';
import { t } from './i18n.js';
import { pickFiles, readBytes } from './transferui.js';

const endOf = (name) => name.split('.').pop().toLowerCase();
const lastOf = (path) => path.split(/[\\/]/).pop();
/** What reads a file, by its name. */
export const importerOf = (name) => SCENE_IMPORTS.find((f) => f.extensions.includes(endOf(name))) ?? null;

/** Pictures of the document as numbers, and numbers as files: what a window can do and the code that writes scenes cannot. */
export const pictureTools = (app) => ({
  pixels: (image) => { const held = app.images?.[image.id]; return held?.rgba && held.width > 0 ? { width: held.width, height: held.height, rgba: held.rgba } : null; },
  encode: ({ width, height, rgba }, mime, quality) => {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const url = canvas.toDataURL(mime, quality);
    // A window that cannot write a kind gives a PNG instead.
    return url.startsWith(`data:${mime};`) ? Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)) : null;
  },
});

/** The files a chosen one names and that were not given, as far as they are in its folder on the desktop. A file found can name more: a few rounds. */
async function withNeighbours(kind, main, files) {
  const all = files.map((f) => ({ name: f.name, bytes: f.bytes }));
  if (!isTauri || !main.path || !kind.companions) return all;
  const folder = main.path.slice(0, main.path.length - lastOf(main.path).length);
  const asked = new Set(all.map((f) => f.name.toLowerCase()));
  let round = [{ name: main.name, bytes: main.bytes }];
  for (let depth = 0; depth < 8 && round.length; depth++) {
    const next = [];
    for (const file of round) {
      let named = [];
      try { named = kind.companions(file.bytes, file.name); } catch { named = []; }
      for (const { name, safe } of named) {
        if (!safe || asked.has(name.toLowerCase()) || all.some((f) => f.name === lastOf(name))) continue;
        asked.add(name.toLowerCase());
        if (asked.size > 2000) return all;
        try { const found = { name, bytes: await readBytes(folder + name) }; all.push(found); next.push(found); } catch { /* told by the importer, which misses it */ }
      }
    }
    round = next;
  }
  return all;
}

export function registerSceneImports(app, { reportLeftOut, decodeImages }) {
  const wrong = (error) => showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error);
  /** Reads every chosen file of a kind into the scene; the others are there for them to use. */
  app.importScene = async (kind, files, values = {}) => {
    const mains = files.filter((f) => kind.extensions.includes(endOf(f.name)));
    if (!mains.length) { if (files.length) throw new Error(t(`Choose the .${kind.extensions[0]} file too`, `.${kind.extensions[0]} 파일도 함께 고르세요`)); return []; }
    const made = [];
    const left = [];
    // Files another one takes in are not read again by themselves.
    const inner = new Set();
    if (mains.length > 1 && kind.companions) for (const f of mains) { try { for (const c of kind.companions(f.bytes, f.name)) for (const o of mains) if (o !== f && lastOf(c.name) === lastOf(o.name)) inner.add(o); } catch { /* read below, where it is told */ } }
    const heads = mains.filter((f) => !inner.has(f));
    for (const main of heads.length ? heads : [mains[0]]) {
      const got = kind.read(app.doc, main.bytes, { ...values, name: main.name.replace(/\.[^.]+$/, ''), fileName: main.name, files: (await withNeighbours(kind, main, files)).filter((f) => f.name !== main.name) });
      made.push(...got);
      left.push(...(got.left ?? []));
      app.log(t(`Imported ${main.name}`, `${main.name} 가져오기 완료`), 'report');
    }
    made.left = [...new Set(left)];
    if (values.import_select_created_objects !== false) { app.doc.selected = made.map((o) => o.id); app.doc.activeId = made.at(-1)?.id ?? app.doc.activeId; }
    app.doc.mode = 'OBJECT';
    app.images = await decodeImages(app.doc, app.images);
    app.commit(t('Import', '가져오기'));
    reportLeftOut(app, made);
    return made;
  };
  /** What was dropped: every kind of scene among the files, with the settings an importer starts with. */
  app.importScenes = async (files) => { for (const kind of SCENE_IMPORTS) if (files.some((f) => importerOf(f.name) === kind)) await app.importScene(kind, files, defaultsOf(getOp(kind.id))); };
  for (const kind of SCENE_IMPORTS) register({
    id: kind.id, en: kind.en, ko: kind.ko, icon: 'import', undo: false, props: [...kind.props.filter((p) => !['files', 'filepath'].includes(p.name)), given('filepath'), { name: 'files', type: 'any', def: null, hidden: true }],
    exec: (_, p) => {
      if (p.filepath && !p.files) app.log(t(`A script asks for the file ${lastOf(String(p.filepath))}: choose it`, `스크립트가 ${lastOf(String(p.filepath))} 파일을 원합니다. 직접 고르세요`), 'report');
      (p.files ? Promise.resolve(p.files) : pickFiles([...kind.extensions, ...(kind.beside ?? [])])).then((files) => app.importScene(kind, files, p)).catch(wrong);
    },
  });
}

/** Files of a drop, read. */
export const droppedFiles = (files) => Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));

/** Files of a drop with folders in it: [{ name: 'folder/file', arrayBuffer(), text() }]; null for a drop of files alone. Has to be asked while the drop is being told. */
export function droppedFolder(transfer) {
  const entries = [...(transfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return null;
  const out = [];
  const go = async (entry, path) => {
    if (out.length > 5000) return;
    if (entry.isFile) { const file = await new Promise((yes, no) => entry.file(yes, no)); out.push({ name: path + file.name, arrayBuffer: () => file.arrayBuffer(), text: () => file.text() }); return; }
    const reader = entry.createReader();
    for (;;) { const list = await new Promise((yes, no) => reader.readEntries(yes, no)); if (!list.length) return; for (const e of list) await go(e, `${path}${entry.name}/`); }
  };
  // Names count from inside the folder that was dropped.
  return (async () => { for (const e of entries) await go(e, ''); const top = entries.length === 1 ? `${entries[0].name}/` : ''; for (const f of out) if (top && f.name.startsWith(top)) f.name = f.name.slice(top.length); return out; })();
}

/** Saves what a scene's exporter made: one file, or several in a folder that is chosen (an archive in a browser). */
export async function saveScene(app, files, stem) {
  if (files.length > 1) return app.deliverFiles(files, stem);
  const [file] = files;
  const end = endOf(file.name);
  const target = await saveBlobFile(file.name, new Blob([file.bytes]), [{ name: end.toUpperCase(), extensions: [end] }]);
  if (target) { app.log(t(`Exported ${target}`, `${target} 내보내기 완료`), 'report'); app.status(t(`Exported ${target}`, `내보내기 완료: ${target}`)); }
  return target;
}
