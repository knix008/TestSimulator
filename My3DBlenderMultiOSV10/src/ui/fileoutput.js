// The files the compositor's File Output nodes make: written into the folder chosen in the node on the desktop, downloaded one by one in a browser. Nothing is written into a
// folder that was neither chosen nor agreed to since the program was started: a document may come from somebody else.
import { outputFiles } from '../core/comp/files.js';
import { filmic } from '../core/pathtracer.js';
import { viewBend } from '../core/viewcurves.js';
import { viewWhite } from '../core/whiteview.js';
import { isTauri, saveBlobFile } from '../platform/native.js';
import { chooseFolder, writeTreeFiles } from '../platform/treefiles.js';
import { ask, showError } from './dialogs.js';
import { t } from './i18n.js';

const agreed = new Set();
const refused = new Set();
/** Lets the user choose a folder for a node; it may be written into from then on. */
export async function chooseOutputFolder() {
  const folder = await chooseFolder();
  if (folder) { agreed.add(folder); refused.delete(folder); }
  return folder;
}
async function mayWrite(folder) {
  if (agreed.has(folder)) return true;
  if (refused.has(folder)) return false;
  const answer = await ask({ title: t('File Output', '파일 출력'), message: t(`The compositor wants to write pictures into “${folder}”.`, `컴포지터가 “${folder}” 폴더에 그림을 쓰려고 합니다.`), buttons: [['cancel', t('Skip', '건너뛰기')], ['write', t('Write', '쓰기'), true]] });
  (answer === 'write' ? agreed : refused).add(folder);
  return answer === 'write';
}

/** The scene's way from light to what is seen, for files that are saved as the render is shown. */
export function lookOf({ exposure = 0, gamma = 1, viewTransform = 'FILMIC', viewCurves = null, whiteBalance = null }) {
  const bend = viewBend(viewCurves);
  const white = viewWhite(whiteBalance);
  const k = 2 ** exposure;
  const toSrgb = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
  const one = (x, c) => (bend ? bend(x, c) : x);
  // `all`: the three colours of the pixel, which another white mixes.
  return (x, c = 0, all = null) => { const y = Math.max(0, (white && all ? all.reduce((sum, v, i) => sum + white[c * 3 + i] * one(v, i), 0) : one(x, c)) * k); return toSrgb(Math.max(0, Math.min(1, viewTransform === 'FILMIC' ? filmic(y * 0.6) : y))) ** (1 / gamma); };
}
export async function lossy(rgba, width, height, type, quality) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);
  const blob = await new Promise((done) => { canvas.toBlob(done, type, quality); });
  if (blob?.type !== type) throw new Error(t(`This window cannot make ${type} files`, `이 창은 ${type} 파일을 만들 수 없습니다`));
  return new Uint8Array(await blob.arrayBuffer());
}
/** A name below a folder: never above it, never a place of its own. */
export const below = (name) => name.split(/[\\/]+/).filter((part) => part && part !== '.' && part !== '..').join('/');

/** Writes what a finished render has for files, once. `frame`: its number goes into the names. */
export async function writeOutputFiles(app, result, frame) {
  const outputs = result?.files;
  if (!outputs?.length) return 0;
  result.files = [];
  const warn = (en, ko) => app.log(t(en, ko), 'warning');
  const ready = [];
  for (const one of outputs) {
    const folder = one.node.values?.base_path ?? '';
    if (!isTauri) ready.push(one);
    else if (!folder) warn('File Output: nothing was written, as no folder is chosen in the node.', '파일 출력: 노드에 폴더를 고르지 않아 아무것도 쓰지 않았습니다.');
    else if (await mayWrite(folder)) ready.push(one);
    else warn(`File Output: nothing was written into ${folder}.`, `파일 출력: ${folder}에 아무것도 쓰지 않았습니다.`);
  }
  const files = [];
  // Each view of a render has files of its own, with its ending.
  for (const suffix of new Set(ready.map((one) => one.suffix ?? ''))) {
    const own = await outputFiles(ready.filter((one) => (one.suffix ?? '') === suffix), frame, { look: lookOf(app.doc.render), lossy, problem: (text) => warn(`File Output: ${text}`, `파일 출력: ${text}`) });
    files.push(...own.map((file) => ({ ...file, name: file.name.replace(/(\.[^./\\]*)?$/, (end) => suffix + end) })));
  }
  if (!files.length) return 0;
  try {
    if (isTauri) await writeTreeFiles(files.map((f) => [`${f.folder.replace(/[\\/]+$/, '')}/${below(f.name)}`, f.bytes]));
    else for (const f of files) await saveBlobFile(below(f.name).replaceAll('/', '_'), new Blob([f.bytes]));
    app.log(t(`File Output: ${files.length} files, frame ${frame}`, `파일 출력: 파일 ${files.length}개, 프레임 ${frame}`), 'report');
    return files.length;
  } catch (error) {
    showError(t('The files of the compositor could not be written', '컴포지터의 파일을 쓸 수 없습니다'), error?.message ?? error);
    return 0;
  }
}
