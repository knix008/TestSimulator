// The files of volume objects: read from where they are on the desktop. A browser cannot go back to a file, so there they are kept in the project.
import { putVolumeFile, volumeFile, volumePath, wantedFiles } from '../core/volumeobj.js';
import { fromBytes } from '../core/bytes64.js';
import { invoke, isTauri } from './native.js';
import { settleStored } from '../core/cachestore.js';
import { realPath, settleTreeFiles } from './treefiles.js';

const folderOf = (path) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
const running = new Map();
let projectPath = () => null;
/** Tells where the project is: a volume that is not where it was is looked for beside it. */
export const setProjectPlace = (f) => { projectPath = f; };

async function readPath(path) {
  if (!isTauri) throw new Error('A browser cannot read a file again by its path: import it and it is packed in the project');
  try { return fromBytes(await invoke('read_base64_file', { path: realPath(path) })); } catch (error) {
    const beside = projectPath() ? folderOf(projectPath()) + path.split(/[\\/]/).pop() : null;
    if (!beside || beside === path) throw error;
    return fromBytes(await invoke('read_base64_file', { path: beside }));
  }
}

/** Reads one file into the store; a failure is kept there as the file's error. */
export function loadVolumeFile(path) {
  if (!running.has(path)) {
    running.set(path, readPath(path).then((bytes) => putVolumeFile(path, bytes), (error) => putVolumeFile(path, null, String(error?.message ?? error))).finally(() => running.delete(path)));
  }
  return running.get(path);
}

/** Waits until every volume of a scene has its file for the frame it is at. */
export async function loadVolumeFrames(doc, frame = doc.frame) {
  await settleStored(doc);
  for (const o of doc.objects) {
    if (o.type !== 'VOLUME' || o.data.packed) continue;
    const path = volumePath(o.data, frame);
    if (path && !volumeFile(path)) await loadVolumeFile(path);
  }
  await settleTreeFiles(doc);
}

/** Files that were asked for while drawing: true when some are being read; `done` is called when they are here. */
export function loadWantedVolumes(done) {
  const list = [...wantedFiles].filter((p) => !running.has(p));
  wantedFiles.clear();
  if (list.length) Promise.all(list.map(loadVolumeFile)).then(done);
  return list.length > 0;
}
