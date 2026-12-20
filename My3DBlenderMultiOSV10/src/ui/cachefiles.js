// Where baked caches are kept: in the project's text, or, on the desktop, as files in a folder which are written as the project is saved (cachestore.js).
import { CACHE_FOLDER, bakedCaches, cachePlaces, openCache, projectText, retryRecord, takeStored, unwritten } from '../core/cachestore.js';
import { touch } from '../core/ops.js';
import { isTauri } from '../platform/native.js';
import { chooseFolder, writeTreeFiles } from '../platform/treefiles.js';
import { progressDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { button, row, select, textField } from './widgets.js';

const folderOf = (path) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

export function connectCaches(app) {
  let home = null; // the project while it is being saved somewhere
  const real = (path) => {
    if (!path.startsWith('//')) return path;
    const project = home ?? app.projectPath;
    if (!project) throw new Error('Save the project first: the path starts at its folder');
    return folderOf(project) + path.slice(2);
  };
  cachePlaces(real);
  /** The text of the project with what was baked; what there is no room for is told. */
  app.projectText = (doc, quiet = false) => {
    const { text, left } = projectText(doc);
    if (left.length && !quiet) app.log(t(`Too large for the project file, not saved: ${left.join(', ')}. ${isTauri ? 'Keep these caches in files on disk.' : 'Bake fewer frames or a coarser grid.'}`, `프로젝트 파일에 넣기에는 너무 커서 저장하지 못했습니다: ${left.join(', ')}. ${isTauri ? '이 캐시는 디스크의 파일로 보관하세요.' : '프레임이나 해상도를 줄여 베이크하세요.'}`), 'warning');
    return text;
  };
  /** Opens every cache that is still packed or in files, or those `which` picks. */
  async function opened(which = () => true) {
    for (let i = 0; i < 600; i++) {
      const states = bakedCaches(app.doc).filter((x) => x.record && which(x)).map(openCache);
      if (!states.includes('WAIT')) return states.find((s) => s !== 'READY') ?? null;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return 'The files were not read in time';
  }
  /** Writes the files of caches that are kept on disk. `to`: where the project goes. True when the project's text is another one now. */
  app.saveCaches = async (to) => {
    if (!isTauri || !to) return false;
    const moves = Boolean(app.projectPath) && folderOf(to) !== folderOf(app.projectPath);
    if (!moves && !unwritten(app.doc).length) return false;
    // What lies beside the old project is read before the new one is made.
    const other = new Set(unwritten(app.doc).filter((x) => !x.files).map((x) => x.name));
    await opened((x) => other.has(x.name) || (moves && x.record.directory?.startsWith('//')));
    home = to;
    try {
      const work = unwritten(app.doc).filter((x) => x.files);
      const files = work.flatMap((x) => x.files.map(([path, bytes]) => [real(path), bytes]));
      if (!files.length) return false;
      const dialog = progressDialog(t('Saving the caches', '캐시 저장 중'));
      try { await writeTreeFiles(files, (n) => dialog.set(n / files.length, files[n - 1][0].split(/[\\/]/).pop())); } finally { dialog.close(); }
      for (const x of work) x.written();
      return true;
    } finally { home = null; }
  };
  /** The text of the project as it is at another place. */
  app.textAt = (to) => { home = to; try { return app.fileText(); } finally { home = null; } };
  /** Caches that came in from files are shown. */
  let waiting = false;
  app.cachesIn = () => {
    const list = bakedCaches(app.doc).filter((x) => x.record && Array.isArray(x.record.frames) && !x.record.error);
    if (!list.length && !waiting) return;
    waiting = list.length > 0;
    touch(app.ctx);
  };
  app.cacheProblem = (match) => bakedCaches(app.doc).find((x) => x.record && match(x))?.record ?? null;
  app.takeStored = takeStored;
  app.openCaches = opened;
}

const small = (name, title, testid, onClick) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick }, icon(name, 12));
/**
 * The rows that say where a cache is kept. `at`: { target, directory }; `set(key, value)`; `match(x)`: which of the document's baked caches it is.
 */
export function cachePlaceRows(app, key, at, set, match) {
  const disk = at.target === 'DISK';
  const record = app.cacheProblem?.(match);
  const out = [];
  if (isTauri) {
    out.push(row(t('Keep In', '보관 위치'), select({ value: disk ? 'DISK' : 'PACKED', options: [['PACKED', t('Project File', '프로젝트 파일')], ['DISK', t('Files on Disk', '디스크의 파일')]], testid: `${key}-target`, onChange: (v) => set('target', v) })));
    if (disk) out.push(
      row(t('Folder', '폴더'), textField({ value: at.directory ?? '', placeholder: CACHE_FOLDER, testid: `${key}-directory`, onChange: (v) => set('directory', v) }), small('folder', t('Choose a folder', '폴더 고르기'), () => chooseFolder().then((p) => p && set('directory', p)).catch((error) => showError(t('Folder', '폴더'), error?.message ?? error)), `${key}-choose`)),
      h('div', { className: 'note-line' }, t('The files are written when the project is saved.', '파일은 프로젝트를 저장할 때 씁니다.')));
  }
  if (record?.error) out.push(
    h('div', { className: 'note-line warn', dataset: { testid: `${key}-problem` } }, t(`The cache could not be read: ${record.error}`, `캐시를 읽지 못했습니다: ${record.error}`)),
    button(t('Read Again', '다시 읽기'), () => { retryRecord(record); touch(app.ctx); app.invalidate(); }, { icon: 'refresh', className: 'block', testid: `${key}-retry` }));
  return out;
}
