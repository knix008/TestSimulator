// The files of a project: taking them all in and out again, packing by itself before saving, paths from the project's folder or whole, what is missing,
// and a window that lists them. What they are and where they are kept is in core/docfiles.js. On the desktop files go where they are told; a browser
// downloads them, and what it could not read again from a path (volumes, fonts, sounds, files of trees) then stays in the project as well.
import { fromBytes } from '../core/bytes64.js';
import { missingFiles } from '../core/clipfiles.js';
import { CAN_PACK, baseName, contentOf, filesToRead, findFile, folderOf, isElsewhere, kindOfCode, letGo, makeAbsolute, makeRelative, movePaths, outsidePaths, projectFiles, takeIn } from '../core/docfiles.js';
import { isChanged } from '../core/imageops.js';
import { register } from '../core/ops.js';
import { choice, given } from '../core/opprops.js';
import { volumeFile } from '../core/volumeobj.js';
import { invoke, isTauri, readFont, saveBlobFile } from '../platform/native.js';
import { chooseFolder, realPath, writeTreeFiles } from '../platform/treefiles.js';
import { askOp } from './askop.js';
import { ask, openDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { recentFiles, setRecentFiles } from './uiops.js';
import { button, toggle } from './widgets.js';

const METHODS = ['USE_LOCAL', 'WRITE_LOCAL', 'USE_ORIGINAL', 'WRITE_ORIGINAL', 'FOLDER'];
const METHOD_NAMES = {
  USE_LOCAL: ['Beside the Project; Use What Is There', '프로젝트 옆에, 있으면 그 파일 쓰기'], WRITE_LOCAL: ['Beside the Project; Write Anew', '프로젝트 옆에 새로 쓰기'],
  USE_ORIGINAL: ['Where They Came From; Use What Is There', '원래 자리에, 있으면 그 파일 쓰기'], WRITE_ORIGINAL: ['Where They Came From; Write Anew', '원래 자리에 새로 쓰기'],
  FOLDER: ['Into a Folder I Choose', '고른 폴더에'], KEEP: ['Keep Them, but Stop Packing by Itself', '그대로 두고 자동 포함만 끄기'], REMOVE: ['Throw the Packed Copies Away', '포함한 사본 버리기'],
};
const KINDS = { IMAGE: ['Image', '이미지', 'image'], SEQUENCE: ['Image Sequence', '연속 이미지', 'image'], MOVIE: ['Movie', '영상', 'video'], SOUND: ['Sound', '소리', 'sound'], VOLUME: ['Volume', '볼륨', 'field'], FONT: ['Font', '글꼴', 'text'], TREE: ['File of a Node', '노드 파일', 'ed-node'], TEXT: ['Text', '텍스트', 'ed-text'], CLIP: ['Clip', '클립', 'ed-clip'], BAKE: ['Bake', '베이크', 'physics'] };

export function registerDocFiles(app) {
  const say = (en, ko, error = false) => { app.log(t(en, ko), error ? 'warning' : 'report'); app.say(t(en, ko), error); };
  const bad = (en, ko) => (error) => { if (error?.name !== 'AbortError') showError(t(en, ko), error?.message ?? error); };
  const project = () => app.projectPath ?? null;
  const read = async (path) => fromBytes(await invoke('read_base64_file', { path: realPath(path) }));
  const isThere = (path) => read(path).then(() => true, () => false);

  // ─────────────── in

  const fontBytes = app.fontFiles ??= new Map();
  /** The content of something outside: { files, index? }, or an error said in words. */
  async function fetchContent(file) {
    if (file.kind === 'FONT') {
      const known = fontBytes.get(file.item);
      const font = known ? { bytes: known, index: 0 } : isTauri ? await readFont(file.item) : null;
      if (!font) throw new Error(t('its file is out of reach: load the font from a file first', '파일에 접근할 수 없습니다: 글꼴을 파일에서 먼저 불러오세요'));
      return { files: [{ name: file.item, bytes: font.bytes }], index: font.index };
    }
    const files = [];
    for (const path of filesToRead(file)) {
      if (isElsewhere(path, project())) throw new Error(t('it is on another computer', '다른 컴퓨터에 있습니다'));
      const held = file.kind === 'VOLUME' ? volumeFile(path)?.bytes : null;
      if (!held && !isTauri) throw new Error(t('a browser cannot read it by its path', '브라우저는 경로로 읽을 수 없습니다'));
      files.push({ name: baseName(path), bytes: held ?? await read(path) });
    }
    return { files };
  }
  async function packOne(file) {
    if (file.kind === 'IMAGE') { app.imageFiles.pack(file.item); return; }
    const { files, index } = await fetchContent(file);
    takeIn(app.doc, file, files, index);
  }
  const unpacked = () => projectFiles(app.doc).filter((f) => CAN_PACK.has(f.kind) && (!f.packed || (f.kind === 'IMAGE' && isChanged(f.item))));
  /** Takes everything in: { n, left: [name: reason] }. */
  async function packAll() {
    const left = [];
    let n = 0;
    for (const file of unpacked()) try { await packOne(file); n++; } catch (error) { left.push(`${file.name}: ${error?.message ?? error}`); }
    if (n) app.commit(t('Pack Resources', '파일을 모두 프로젝트에 포함'));
    return { n, left };
  }
  const told = ({ n, left }) => {
    say(`${n} files packed${left.length ? `, ${left.length} could not be` : ''}`, `파일 ${n}개를 프로젝트에 포함${left.length ? `, ${left.length}개는 하지 못함` : ''}`, left.length > 0);
    for (const x of left) app.log(x, 'warning');
    app.filesWindow?.refresh();
  };
  /** Before a project is written. */
  app.beforeSave = async () => { if (!app.doc.autopack) return; const r = await packAll(); if (r.left.length) told(r); };
  /** After it was written somewhere: true when paths had to be said anew, and the file has to be written again. */
  app.afterSave = (from, to) => { const n = isTauri ? movePaths(app.doc, from, to) : 0; if (n) app.commitSelection?.(); return n > 0; };

  // ─────────────── out

  const numbered = (path, n) => path.replace(/(\.[^.\\/]*)?$/, (end) => `_${n}${end}`);
  /** Where the files of a thing go: { file, places: [{ path, bytes }] }; a picture makes its bytes itself. */
  function planOf(file, method, directory) {
    const image = file.kind === 'IMAGE';
    const content = image ? { folder: 'textures', original: file.path ? folderOf(file.path) : null, files: [{ name: baseName(app.imageFiles.unpackedName(file.item)) }] } : contentOf(app.doc, file);
    const folder = method === 'FOLDER' ? `${directory.replace(/[\\/]+$/, '')}/` : /ORIGINAL$/.test(method) && content.original ? content.original : `//${content.folder}/`;
    return { file, folder, places: content.files.map((f) => ({ path: folder + f.name, bytes: f.bytes ?? null })) };
  }
  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  async function unpackList(list, method, directory = '') {
    if (method === 'REMOVE') {
      for (const f of list) if (f.kind === 'IMAGE') await app.imageFiles.unpack(f.item, 'REMOVE'); else if (f.kind === 'VOLUME') delete f.item.packed; else if (f.kind === 'TREE') delete app.doc.packedFiles[f.item]; else if (f.kind === 'FONT') delete app.doc.fonts[f.item];
      return { n: list.filter((f) => f.kind !== 'SOUND').length, stay: 0 };
    }
    if (!isTauri) {
      let stay = 0;
      for (const f of list) {
        if (f.kind === 'IMAGE') { await app.imageFiles.unpack(f.item, method); continue; }
        for (const { name, bytes } of contentOf(app.doc, f).files) await saveBlobFile(name, new Blob([bytes]));
        stay++;
      }
      return { n: list.length, stay };
    }
    const plans = list.map((f) => planOf(f, method, directory)).filter((p) => p.places.length);
    if (!project() && plans.some((p) => p.folder.startsWith('//'))) throw new Error(t('Save the project first: the files go beside it. Or choose a folder for them.', '프로젝트를 먼저 저장하세요. 파일이 그 옆에 놓입니다. 아니면 폴더를 고르세요.'));
    const use = method.startsWith('USE');
    const clash = [];
    const fresh = [];
    for (const plan of plans) for (const place of plan.places) {
      const now = await read(place.path).catch(() => null);
      place.there = Boolean(now);
      if (!now) fresh.push(place); else if (!use && !(place.bytes && sameBytes(now, place.bytes))) clash.push(place);
    }
    // A document may come from somebody else: what it says about places elsewhere is shown before anything is written there.
    const afar = method === 'FOLDER' ? [] : fresh.filter((p) => !p.path.startsWith('//')).map((p) => p.path);
    const few = (paths) => `${paths.slice(0, 4).join(', ')}${paths.length > 4 ? ' …' : ''}`;
    if (afar.length && await ask({ title: t('Unpack Files', '파일 꺼내기'), message: t(`Write ${afar.length} files here? ${few(afar)}`, `파일 ${afar.length}개를 여기에 쓸까요? ${few(afar)}`), buttons: [['cancel', t('Cancel', '취소')], ['write', t('Write', '쓰기'), true]] }) !== 'write') return null;
    if (clash.length) {
      const answer = await ask({ title: t('Unpack Files', '파일 꺼내기'), message: t(`${clash.length} files are there already: ${few(clash.map((p) => p.path))}`, `이미 있는 파일 ${clash.length}개: ${few(clash.map((p) => p.path))}`), buttons: [['cancel', t('Cancel', '취소')], ['names', t('Use Other Names', '다른 이름으로')], ['over', t('Write Over', '덮어쓰기'), true]] });
      if (answer !== 'names' && answer !== 'over') return null;
      if (answer === 'names') for (const place of clash) { let n = 1; while (await isThere(numbered(place.path, n))) n++; place.path = numbered(place.path, n); place.there = false; }
    }
    for (const { file, folder, places } of plans) {
      if (file.kind === 'IMAGE') { await app.imageFiles.unpack(file.item, use ? method : method === 'FOLDER' ? 'WRITE_LOCAL' : method, { place: places[0].path, agreed: true }); continue; }
      await writeTreeFiles(places.filter((p) => !(use && p.there)).map((p) => [p.path, p.bytes]));
      letGo(app.doc, file, folder, places.map((p) => ({ name: baseName(p.path) })));
    }
    return { n: plans.length, stay: 0 };
  }
  const unpackThen = async (list, p) => {
    let { directory } = p;
    if (p.method === 'FOLDER' && isTauri && !directory) { directory = await (app.chooseFolder ?? chooseFolder)(); if (!directory) return; }
    const r = await unpackList(list, p.method, directory);
    if (!r) return;
    app.commit(t('Unpack Files', '파일 꺼내기'));
    app.invalidate();
    say(`${r.n} files unpacked${r.stay ? `; ${r.stay} also stay in the project, as a browser cannot read them again` : ''}`, `파일 ${r.n}개를 꺼냄${r.stay ? `. ${r.stay}개는 브라우저가 다시 읽을 수 없어 프로젝트에도 남음` : ''}`);
    app.filesWindow?.refresh();
  };
  const packedNow = () => projectFiles(app.doc).filter((f) => f.packed && CAN_PACK.has(f.kind));

  // ─────────────── operators

  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `file.${id}`, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  op('autopack_toggle', 'Automatically Pack Resources', '저장할 때 파일 자동 포함', 'sync', () => {
    app.doc.autopack = !app.doc.autopack;
    if (app.doc.autopack) packAll().then((r) => { if (!r.n) app.commit(t('Automatically Pack', '자동 포함')); told(r); }).catch(bad('The files could not be packed', '파일을 포함할 수 없습니다'));
    else { app.commit(t('Automatically Pack', '자동 포함')); say('Files are no longer packed by themselves', '파일을 더는 자동으로 포함하지 않습니다'); }
  });
  op('pack_all', 'Pack Resources', '파일을 모두 프로젝트에 포함', 'pack', () => { packAll().then(told).catch(bad('The files could not be packed', '파일을 포함할 수 없습니다')); }, [], { poll: () => unpacked().length > 0 });
  op('pack_item', 'Pack Item', '파일 하나 포함', 'pack', (p) => {
    const file = findFile(app.doc, p.id_type, p.id_name);
    if (!file || !CAN_PACK.has(file.kind)) return false;
    packOne(file).then(() => { app.commit(t('Pack Item', '파일 하나 포함')); app.filesWindow?.refresh(); }).catch(bad('The file could not be packed', '파일을 포함할 수 없습니다'));
    return true;
  }, [given('id_name', ''), given('id_type', '')]);
  const METHOD = (list) => ({ ...choice('method', 'Method', '방법', 'USE_LOCAL', list), names: METHOD_NAMES });
  const PLACE = [given('directory', ''), given('ask', true)];
  const fail = bad('The files could not be unpacked', '파일을 꺼낼 수 없습니다');
  op('unpack_all', 'Unpack Resources...', '포함한 파일 모두 꺼내기...', 'unpack', (p) => {
    const list = packedNow();
    const go = (q) => {
      if (app.doc.autopack) app.doc.autopack = false;
      if (q.method === 'KEEP') { app.commit(t('Automatically Pack', '자동 포함')); app.filesWindow?.refresh(); return; }
      unpackThen(list, q).catch(fail);
    };
    if (!p.ask) { go(p); return undefined; }
    if (isTauri) { askOp(app, 'file.unpack_all', { width: 440, height: 170, run: (q) => go({ ...q, ask: false }) }); return undefined; }
    ask({ title: t('Unpack Resources', '포함한 파일 모두 꺼내기'), message: t(`${list.length} files will be downloaded one after the other.`, `파일 ${list.length}개를 차례로 내려받습니다.`), buttons: [['cancel', t('Cancel', '취소')], ['go', t('Download', '내려받기'), true]] }).then((answer) => { if (answer === 'go') go({ ...p, method: 'WRITE_LOCAL' }); });
    return undefined;
  }, [METHOD([...METHODS, 'KEEP', 'REMOVE']), ...PLACE], { poll: () => packedNow().length > 0 });
  op('unpack_item', 'Unpack Item...', '파일 하나 꺼내기...', 'unpack', (p) => {
    const kind = typeof p.id_type === 'number' ? kindOfCode(p.id_type) : p.id_type;
    const file = findFile(app.doc, kind, p.id_name);
    if (!file?.packed || (!CAN_PACK.has(file.kind) && file.kind !== 'MOVIE')) return false;
    const go = (q) => unpackThen([file], q).catch(fail);
    if (p.ask && isTauri) askOp(app, 'file.unpack_item', { width: 440, height: 170, run: (q) => go(q) }); else go(p);
    return undefined;
  }, [METHOD(METHODS), given('id_name', ''), given('id_type', 'IMAGE'), ...PLACE]);

  const paths = (id, en, ko, name, how) => op(id, en, ko, name, () => {
    if (!project()) { say('Save the project first: paths are counted from its folder', '프로젝트를 먼저 저장하세요. 경로는 그 폴더에서 셉니다', true); return false; }
    const r = how(app.doc, project());
    if (r.changed) app.commit(t(en, ko));
    say(`${r.changed} paths changed${r.left.length ? `, ${r.left.length} left as they are` : ''}`, `경로 ${r.changed}개를 바꿈${r.left.length ? `, ${r.left.length}개는 그대로 둠` : ''}`, r.left.length > 0);
    for (const x of r.left) app.log(x, 'warning');
    app.filesWindow?.refresh();
    return true;
  });
  paths('make_paths_relative', 'Make Paths Relative', '경로를 프로젝트 기준으로', 'link', makeRelative);
  paths('make_paths_absolute', 'Make Paths Absolute', '경로를 전체 경로로', 'folder', makeAbsolute);

  /** What is not where the project says: [{ kind, name, path, why }]. */
  async function missing() {
    const out = [];
    const seen = new Map();
    for (const c of app.doc.clips ?? []) { const n = missingFiles(c); if (n) out.push({ kind: 'CLIP', name: c.name, path: c.missing ?? null, why: t(`${n} files are missing`, `파일 ${n}개가 없습니다`) }); }
    for (const x of outsidePaths(app.doc)) {
      const path = x.holder[x.key];
      if (x.key === 'missing' || x.folder) continue;
      // A browser cannot look: what lives in the project alone is told by what is there of it.
      if (!isTauri) { if (x.kind === 'TREE' || (x.kind === 'VOLUME' && !volumeFile(path)?.bytes)) out.push({ kind: x.kind, name: x.name, path, why: t('not in the project', '프로젝트에 없습니다') }); continue; }
      const list = x.kind === 'VOLUME' ? filesToRead({ kind: 'VOLUME', item: x.data }) : [path];
      for (const p of list) {
        if (isElsewhere(p, project())) { out.push({ kind: x.kind, name: x.name, path: p, why: t('on another computer: not looked for', '다른 컴퓨터에 있어 찾아보지 않았습니다') }); continue; }
        if (!seen.has(p)) seen.set(p, await isThere(p));
        if (!seen.get(p)) out.push({ kind: x.kind, name: x.name, path: p, why: t('not there', '그 자리에 없습니다') });
      }
    }
    return out;
  }
  app.missingFiles = missing;
  op('report_missing_files', 'Report Missing Files', '없는 파일 알아보기', 'search', () => {
    missing().then((list) => {
      app.lastMissing = list;
      if (!list.length) { say('No file is missing', '없는 파일이 없습니다'); app.filesWindow?.refresh(); return; }
      say(`${list.length} files are missing`, `파일 ${list.length}개가 없습니다`, true);
      for (const x of list) app.log(`${x.name}: ${x.path ?? ''} (${x.why})`, 'warning');
      if (app.filesWindow) app.filesWindow.refresh();
      else openDialog({ id: 'missing-files', title: t('Missing Files', '없는 파일'), icon: 'search', width: 620, height: 320, body: h('div', { className: 'file-list', dataset: { testid: 'missing-files' } }, list.map((x) => h('div', { className: 'file-row' }, icon(KINDS[x.kind][2], 14), h('strong', { title: x.name }, x.name), h('span', { title: x.path ?? '' }, x.path ?? ''), h('em', null, x.why)))) });
    }).catch(bad('The files could not be looked for', '파일을 찾아볼 수 없습니다'));
  });
  op('reset_recent', 'Reset Recent', '최근 파일 목록 지우기', 'clear', () => { setRecentFiles([]); app.say(t('The list of recent files is empty', '최근 파일 목록을 지웠습니다')); }, [], { poll: () => recentFiles().length > 0 });

  // ─────────────── the window

  function openFiles() {
    const list = h('div', { className: 'file-list', dataset: { testid: 'project-files' } });
    const auto = toggle({ value: Boolean(app.doc.autopack), label: t('Pack everything before saving', '저장하기 전에 모두 포함'), testid: 'files-autopack', onChange: () => app.op('file.autopack_toggle') });
    const tool = (id, name, en, ko) => button(t(en, ko), () => app.op(id), { icon: name, testid: `files-${id.slice(5)}`, title: t(en, ko) });
    const refresh = () => {
      const gone = new Set((app.lastMissing ?? []).map((x) => x.path));
      auto.querySelector('input').checked = Boolean(app.doc.autopack);
      const rows = projectFiles(app.doc).map((f) => {
        const [en, ko, name] = KINDS[f.kind];
        const where = f.packed ? t('In the project', '프로젝트 안') : f.path ?? (f.kind === 'FONT' ? t('Installed font', '설치된 글꼴') : t('Not packed yet', '아직 포함하지 않음'));
        const way = f.packed ? ['file.unpack_item', 'unpack', t('Unpack', '꺼내기')] : ['file.pack_item', 'pack', t('Pack', '포함')];
        const can = CAN_PACK.has(f.kind) || (f.kind === 'MOVIE' && f.packed);
        return h('div', { className: `file-row${gone.has(f.path) ? ' gone' : ''}`, dataset: { file: f.id } }, icon(name, 14), h('strong', { title: f.name }, f.name), h('em', null, t(en, ko)), h('span', { title: where }, where),
          can ? h('button', { type: 'button', className: 'icon-btn', title: way[2], onClick: () => app.op(way[0], { id_name: f.id, id_type: f.kind }) }, icon(way[1], 14)) : h('i'));
      });
      list.replaceChildren(...(rows.length ? rows : [h('div', { className: 'empty-note' }, t('This project uses no files.', '이 프로젝트가 쓰는 파일이 없습니다.'))]));
    };
    app.filesWindow = { refresh };
    refresh();
    openDialog({
      id: 'project-files', title: t('Files of This Project', '프로젝트가 쓰는 파일'), icon: 'pack', width: 720, height: 460, onClose: () => { app.filesWindow = null; app.lastMissing = null; },
      body: h('div', { className: 'files-window' }, h('div', { className: 'files-tools' }, tool('file.pack_all', 'pack', 'Pack All', '모두 포함'), tool('file.unpack_all', 'unpack', 'Unpack All...', '모두 꺼내기...'), tool('file.report_missing_files', 'search', 'Find What Is Missing', '없는 파일 찾기'), tool('file.make_paths_relative', 'link', 'Relative Paths', '프로젝트 기준 경로'), tool('file.make_paths_absolute', 'folder', 'Absolute Paths', '전체 경로')), auto, list),
    });
  }
  op('show_files', 'Files of This Project...', '프로젝트가 쓰는 파일...', 'pack', () => { openFiles(); });
  /** The submenu of the File menu. */
  app.fileRows.external = () => {
    const row = (id, label, name, more = {}) => ({ label, icon: name, op: `file.${id}`, testid: `file-${id}`, disabled: !app.canRun(`file.${id}`), onClick: () => app.op(`file.${id}`), ...more });
    return { label: t('External Data', '외부 파일'), icon: 'pack', testid: 'menu-external', items: () => [
      row('show_files', t('Files of This Project...', '프로젝트가 쓰는 파일...'), 'data'), null,
      row('autopack_toggle', t('Automatically Pack Resources', '저장할 때 파일 자동 포함'), 'sync', { checked: Boolean(app.doc.autopack) }), row('pack_all', t('Pack Resources', '모두 프로젝트에 포함'), 'pack'), row('unpack_all', t('Unpack Resources...', '포함한 파일 모두 꺼내기...'), 'unpack'), null,
      row('make_paths_relative', t('Make Paths Relative', '경로를 프로젝트 기준으로'), 'link'), row('make_paths_absolute', t('Make Paths Absolute', '경로를 전체 경로로'), 'folder'), null,
      row('report_missing_files', t('Report Missing Files', '없는 파일 알아보기'), 'search'),
    ] };
  };

}
