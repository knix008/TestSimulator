// Opening and saving by Blender's names, recent files, and what keeps work from being lost: a copy every few minutes and one of the last session, in the
// program's own storage (a database of the browser or the desktop's web view), never in the user's folders.
import { applyKeymap } from '../core/keymap.js';
import { getOp, register } from '../core/ops.js';
import { bool, choice, given, text as words } from '../core/opprops.js';
import { deserialize } from '../core/doc.js';
import { nextFileName } from '../core/filenames.js';
import { isTauri, readTextFile } from '../platform/native.js';
import { realPath } from '../platform/treefiles.js';
import { ask, openDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu } from './menus.js';
import { button } from './widgets.js';
import { loadProjectText, recentFiles, setRecentFiles } from './uiops.js';

// ─────────────── the copies: { key, time, name, path, text }
const KEEP = 5;
let opened = null;
const store = () => (opened ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('my3d-sessions', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kept', { keyPath: 'key' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));
const ask1 = (mode, what) => store().then((db) => new Promise((resolve, reject) => { const r = what(db.transaction('kept', mode).objectStore('kept')); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }));
const copies = { all: () => ask1('readonly', (s) => s.getAll()).catch(() => []), put: (x) => ask1('readwrite', (s) => s.put(x)), drop: (key) => ask1('readwrite', (s) => s.delete(key)) };

export function connectFiles(app) {
  const run = `auto-${Date.now().toString(36)}`;
  let saved = null;
  let last = performance.now();
  const here = () => app.ctx.history.current?.text ?? null;
  const record = (key) => ({ key, time: Date.now(), name: app.projectName ?? null, path: app.projectPath ?? null, text: app.fileText(true) });
  /** A copy of what is being worked on, when it has changed since the last one. */
  app.autoSave = async () => {
    if (!app.isDirty() || here() === saved) return false;
    const now = here();
    try {
      await copies.put(record(run));
      saved = now;
      const old = (await copies.all()).filter((x) => x.key.startsWith('auto-')).sort((a, b) => b.time - a.time).slice(KEEP);
      for (const x of old) await copies.drop(x.key);
      return true;
    } catch (error) { app.log(t(`No copy could be kept: ${error?.message ?? error}`, `자동 저장을 하지 못했습니다: ${error?.message ?? error}`), 'warning'); return false; }
  };
  app.keptCopies = () => copies.all();
  /** What was open when the program ends, for the next time. */
  app.keepSession = async () => { try { if (here() && app.doc.objects.length) await copies.put(record('last')); } catch { /* no storage: nothing to come back to */ } };
  setInterval(() => {
    const minutes = app.settings.autoSaveMinutes ?? 2;
    if (app.settings.autoSave === false || performance.now() - last < minutes * 60000 || app.playing || app.isRendering?.()) return;
    last = performance.now();
    (globalThis.requestIdleCallback ?? ((f) => f()))(() => app.autoSave());
  }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !isTauri && app.isDirty()) app.keepSession(); });

  const restore = async (x, keepPath) => {
    app.replaceDocument(x.text, true);
    app.projectName = x.name;
    app.projectPath = keepPath ? x.path : null;
    app.images = await app.tools.decodeImages(app.doc);
    // It is not what is in the file: to be saved yet.
    app.savedRev = null;
    app.updateTitle();
    app.invalidate();
  };
  app.restoreCopy = async (key) => {
    const x = (await copies.all()).find((y) => y.key === key);
    if (!x || !(await app.confirmDiscard())) return false;
    try { await restore(x, key === 'last'); app.say(t('Brought back', '되살렸습니다')); return true; } catch (error) { showError(t('The copy could not be opened', '복사본을 열 수 없습니다'), error?.message ?? error); return false; }
  };
  app.openCopies = async () => {
    const list = (await copies.all()).sort((a, b) => b.time - a.time);
    const body = h('div', { className: 'copies', dataset: { testid: 'copies' } }, list.length ? list.map((x) => h('button', { type: 'button', className: 'copy-row', dataset: { testid: `copy-${x.key}` }, onClick: () => { dialog.then((d) => d.close()); app.restoreCopy(x.key); } },
      icon(x.key === 'last' ? 'history' : 'clock', 15), h('strong', null, x.name ?? t('(unsaved)', '(저장 안 됨)')), h('span', null, x.key === 'last' ? t('Last session', '지난 작업') : t('Auto-save', '자동 저장')), h('span', null, new Date(x.time).toLocaleString()), h('span', null, `${(x.text.length / 1024).toFixed(0)} KB`)))
      : h('div', { className: 'empty-note' }, t('There are no copies yet. One is made every few minutes while there are unsaved changes.', '아직 복사본이 없습니다. 저장하지 않은 변경이 있으면 몇 분마다 만듭니다.')));
    const dialog = openDialog({ id: 'copies', title: t('Recover', '되살리기'), icon: 'history', width: 560, height: 320, body });
  };
  app.confirmDiscard ??= async () => {
    if (!app.isDirty()) return true;
    const answer = await ask({ title: t('Save changes?', '변경 내용을 저장할까요?'), message: t('This project has unsaved changes.', '저장하지 않은 변경 내용이 있습니다.'), buttons: [['save', t('Save', '저장'), true], ['discard', t("Don't Save", '저장 안 함')], ['cancel', t('Cancel', '취소')]] });
    return answer === 'save' ? app.saveProject() : answer === 'discard';
  };
  /** Rows of the File menu. */
  const entry = (id, label, name, props = {}, tail = '') => ({ label, icon: name, op: id, testid: `file-${id}${tail}`, disabled: !app.canRun(id), onClick: () => app.op(id, props) });
  app.fileRows = {
    save: () => [{ ...entry('wm.save_mainfile', t('Save with the Next Number', '다음 번호로 저장'), 'add', { incremental: true }), shortcut: 'Ctrl+Alt+S' }, entry('wm.save_as_mainfile', t('Save a Copy...', '복사본 저장...'), 'duplicate', { copy: true })],
    recover: () => ({ label: t('Recover', '되살리기'), icon: 'history', testid: 'menu-recover', items: () => [entry('wm.recover_last_session', t('Last Session', '지난 작업'), 'history'), entry('wm.recover_auto_save', t('Auto-Saved Copies...', '자동 저장한 복사본...'), 'clock')] }),
    recent: () => (recentFiles().length ? [null, entry('wm.clear_recent_files', t('Clear the List', '목록 지우기'), 'clear'), entry('wm.clear_recent_files', t('Clear Files That Are Gone', '없어진 파일만 지우기'), 'clear', { remove: 'MISSING' }, '-missing')] : []),
    templates: () => ({ label: t('New for', '작업별 새 파일'), icon: 'template', testid: 'menu-templates', items: () => [['modeling', 'Modeling', '모델링', 'mesh'], ['sculpting', 'Sculpting', '스컬프팅', 'tool-brush'], ['animation', 'Animation', '애니메이션', 'ed-timeline'], ['gpencil', '2D Animation', '2D 애니메이션', 'gpencil'], ['shading', 'Shading', '셰이딩', 'material'], ['geonodes', 'Geometry Nodes', '지오메트리 노드', 'mod-nodes'], ['tracking', 'Tracking', '트래킹', 'ed-clip'], ['video', 'Video Editing', '영상 편집', 'ed-sequencer']].map(([id, en, ko, name]) => entry('wm.read_homefile', t(en, ko), name, { app_template: id }, `-${id}`)) }),
  };

  // ─────────────── texts that are files outside
  const states = new Map();
  app.textFiles = {
    clash: (text) => states.get(text.id) ?? null,
    async check(text) {
      if (!isTauri || !text.path) return null;
      let state = null;
      try { const file = await readTextFile(realPath(text.path)); if (file.text.replace(/\r\n/g, '\n') !== (text.disk ?? text.body)) state = text.ignored === file.text ? null : 'CHANGED'; } catch { state = 'GONE'; }
      if (state !== (states.get(text.id) ?? null)) { if (state) states.set(text.id, state); else states.delete(text.id); app.invalidate(); }
      return state;
    },
    settle: (text) => { states.delete(text.id); },
  };
}

/** Preferences › Files. */
export function filesPage(app, check, number) {
  return [
    check(t('Keep a copy of unsaved work', '저장하지 않은 작업의 복사본 만들기'), 'autoSave'),
    number(t('Every', '간격'), 'autoSaveMinutes', 2, 1, 60, 1, t(' min', '분')),
    check(t('Open the workspaces a file was saved with', '파일에 저장된 워크스페이스도 열기'), 'loadUi'),
    h('div', { className: 'btn-row pref-buttons' }, button(t('Saved Copies...', '저장된 복사본...'), () => app.openCopies(), { icon: 'history', testid: 'pref-copies' }), ...(isTauri ? [button(t('Clear Recent Files', '최근 파일 목록 지우기'), () => app.op('wm.clear_recent_files'), { icon: 'clear', testid: 'pref-clear-recent' })] : [])),
    h('div', { className: 'btn-row pref-buttons' }, button(t('Factory Preferences', '환경 설정 초기화'), () => app.op('wm.read_factory_userpref'), { icon: 'reset', testid: 'pref-factory' })),
  ];
}

/** A card about an operator or a property: what it is called, its settings and what they may be. */
function showAbout(app, id) {
  const op = getOp(id);
  if (!op) return false;
  const kind = (p) => (p.type === 'enum' ? p.options.map((x) => (typeof x === 'string' ? x : x[0])).join(' · ') : [p.min, p.max].some(Number.isFinite) ? `${Number.isFinite(p.min) ? p.min : '…'} – ${Number.isFinite(p.max) ? p.max : '…'}` : { bool: t('on or off', '켜짐·꺼짐'), string: t('text', '글자') }[p.type] ?? p.type);
  openDialog({
    id: 'op-card', title: nameOf(op), icon: op.icon ?? 'tool', width: 520, height: 380,
    body: h('div', { className: 'op-card', dataset: { testid: 'op-card' } },
      h('code', null, `bpy.ops.${id}()`), h('div', { className: 'note-line' }, `${t('Key', '단축키')}: ${op.key ?? t('(none)', '(없음)')}${app.canRun(id) ? '' : ` · ${t('not available right now', '지금은 쓸 수 없음')}`}`),
      op.props.filter((p) => !p.hidden).map((p) => h('div', { className: 'op-card-row' }, h('strong', null, nameOf(p)), h('code', null, p.name), h('span', null, kind(p)), h('small', null, JSON.stringify(typeof p.def === 'function' ? p.def() : p.def) ?? '')))),
  });
  void enumName;
  return true;
}

export function registerFileOps(app) {
  const { tools, settings, ctx } = app;
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `wm.${id}`, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const PATH = given('filepath', '');
  const write = async (path, copy) => {
    await app.beforeSave?.();
    if (/[\\/]/.test(path)) await app.saveCaches?.(path);
    const target = await tools.saveTextFile(path.split(/[\\/]/).pop(), app.fileText(), [{ name: 'My3DBlender', extensions: ['my3d'] }], isTauri && /[\\/]/.test(path) ? path : null);
    if (!target) return false;
    const written = await app.saveCaches?.(target);
    if ((!copy && app.afterSave?.(app.projectPath, target)) || written) await tools.saveTextFile('', app.textAt(target), [], target);
    if (!copy) { app.projectName = target.split(/[\\/]/).pop(); if (isTauri) app.projectPath = target; app.fileSaved(); }
    app.say(t(`Saved ${target}`, `저장 완료: ${target}`));
    app.log(t(`Saved ${target}`, `${target} 저장 완료`), 'report');
    return true;
  };
  const failed = (error) => showError(t('Could not save', '저장할 수 없습니다'), error?.message ?? error);
  const there = async (path) => { try { await readTextFile(path); return true; } catch { return false; } };
  op('save_mainfile', 'Save File', '파일 저장', 'save', (p) => {
    (async () => {
      let ok = false;
      if (p.incremental && (app.projectPath || app.projectName)) {
        let path = nextFileName(app.projectPath ?? app.projectName);
        // On the disk the next number that is free; in a browser the downloads are not to be seen.
        for (let i = 0; i < 999 && isTauri && await there(path); i++) path = nextFileName(path);
        ok = await write(path, false);
      } else if (p.filepath) ok = await write(p.filepath, false);
      else ok = await app.saveProject();
      if (ok && p.exit) tools.requestClose();
    })().catch(failed);
  }, [PATH, given('exit', false), bool('incremental', 'Save with the Next Number', '다음 번호로 저장')]);
  op('save_as_mainfile', 'Save File As', '다른 이름으로 저장', 'save', (p) => {
    if (!p.copy && !p.filepath) { app.saveProject(true); return; }
    const name = p.filepath || (p.copy ? nextFileName(app.projectName ?? `${t('untitled', '제목없음')}.my3d`) : app.projectName);
    write(name, p.copy).catch(failed);
  }, [PATH, bool('copy', 'Save a Copy', '복사본으로 저장')]);
  op('open_mainfile', 'Open File', '파일 열기', 'open', (p) => {
    const was = settings.loadUi;
    const done = () => { if (was === undefined) delete settings.loadUi; else settings.loadUi = was; };
    if (!p.filepath) { app.op('wm.open'); return undefined; }
    if (!isTauri) { app.say(t('A browser cannot open a file by its path', '브라우저에서는 경로로 파일을 열 수 없습니다'), true); return undefined; }
    app.confirmDiscard().then(async (go) => { if (!go) return; settings.loadUi = p.load_ui; try { await loadProjectText(app, p.filepath); } finally { done(); } });
    return undefined;
  }, [PATH, bool('load_ui', 'Load UI', '워크스페이스도 열기', true), given('use_scripts', false)]);
  op('revert_mainfile', 'Revert', '저장한 상태로 되돌리기', 'undo', () => app.op('wm.revert'), [given('use_scripts', false)], { poll: () => Boolean(app.projectPath) });
  const fresh = (text) => app.confirmDiscard().then((go) => { if (!go) return; app.replaceDocument(text, true); app.projectPath = null; app.projectName = null; app.fileSaved(); });
  op('read_homefile', 'Reload Start-Up File', '시작 파일 열기', 'home', (p) => {
    if (p.app_template) return void app.newFromTemplate({ '2d_animation': 'gpencil', storyboarding: 'gpencil', vfx: 'tracking', video_editing: 'video' }[p.app_template.toLowerCase()] ?? p.app_template.toLowerCase());
    if (p.use_empty) return void app.op('wm.new_empty');
    if (p.use_factory_startup) return void fresh(tools.factoryText());
    if (p.use_splash) app.showStart();
    return void app.op('wm.new');
  }, [PATH, given('load_ui', true), given('use_splash', false), given('use_factory_startup', false), given('app_template', ''), given('use_empty', false)]);
  op('recover_last_session', 'Recover Last Session', '지난 작업 되살리기', 'history', () => { app.keptCopies().then((list) => { if (list.some((x) => x.key === 'last')) app.restoreCopy('last'); else app.status(t('There is no last session to bring back', '되살릴 지난 작업이 없습니다'), true); }); }, [given('use_scripts', false)]);
  op('recover_auto_save', 'Recover Auto Save', '자동 저장본 되살리기', 'clock', (p) => { if (p.filepath) app.restoreCopy(p.filepath); else app.openCopies(); }, [PATH, given('use_scripts', false)]);
  op('clear_recent_files', 'Clear Recent Files List', '최근 파일 목록 지우기', 'clear', (p) => {
    const list = recentFiles();
    if (!list.length) return false;
    if (p.remove === 'ALL') { setRecentFiles([]); return true; }
    Promise.all(list.map(async (path) => [path, await there(path)])).then((found) => { const left = found.filter(([, ok]) => ok).map(([path]) => path); setRecentFiles(left); app.status(t(`${list.length - left.length} removed`, `${list.length - left.length}개를 지웠습니다`)); });
    return true;
  }, [choice('remove', 'Remove', '지울 것', 'ALL', ['ALL', 'MISSING'])]);
  op('read_history', 'Reload History File', '최근 파일 목록 다시 읽기', 'refresh', () => { app.say(t(`${recentFiles().length} recent files`, `최근 파일 ${recentFiles().length}개`)); });
  op('quit_blender', 'Quit', '끝내기', 'power', () => { tools.requestClose(); }, [], { key: 'Ctrl+Q' });

  // ─────────────── preferences
  op('save_userpref', 'Save Preferences', '환경 설정 저장', 'save', () => { tools.saveSettings(); });
  op('read_userpref', 'Load Preferences', '환경 설정 불러오기', 'refresh', () => { const kept = tools.keptSettings(); if (!kept) return false; tools.restoreSettings(kept); return true; });
  op('read_factory_userpref', 'Load Factory Preferences', '환경 설정 초기화', 'reset', (p) => {
    const go = () => {
      // The connection to an assistant and the add-ons are not settings of the program's look and feel.
      const { ai, addons, language } = settings;
      for (const k of Object.keys(settings)) delete settings[k];
      applyKeymap({});
      tools.restoreSettings({ ...tools.factorySettings(), ai, addons, language });
      tools.saveSettings();
    };
    if (p.ask) ask({ title: t('Factory Preferences', '환경 설정 초기화'), message: t('Put every preference back as it was at first, with your themes and key maps? The language, the add-ons and the AI connection stay.', '내 테마와 단축키 모음까지 모든 환경 설정을 처음 상태로 되돌릴까요? 언어, 애드온, AI 연결은 그대로입니다.'), buttons: [['yes', t('Restore', '되돌리기'), true], ['no', t('Cancel', '취소')]] }).then((answer) => { if (answer === 'yes') go(); }); else go();
  }, [given('use_factory_startup_app_template_only', false), given('ask', true)]);

  // ─────────────── help
  op('splash', 'Start Screen', '시작 화면', 'home', () => { app.showStart(); });
  op('splash_about', 'About', '정보', 'ed-info', () => { tools.openAbout(); });
  op('doc_view_manual', 'View Manual', '설명서 보기', 'guide', () => { tools.openDoc('UsersGuide'); }, [given('doc_id', '')]);
  op('doc_view', 'View Documentation', '작업 설명 보기', 'help', (p) => showAbout(app, p.doc_id), [{ ...words('doc_id', 'Doc ID', '이름'), hidden: true }]);
  op('doc_view_manual_ui_context', 'Help on What Is Under the Pointer', '가리키는 것의 도움말', 'help', () => { const id = app.pointer.el?.closest?.('[data-op]')?.dataset.op; if (id && showAbout(app, id)) return; tools.openDoc('UsersGuide'); }, [], { key: 'F1' });

  // ─────────────── files dropped on the window
  const ext = (name) => name.split('.').pop().toLowerCase();
  const dropped = (p) => (p.filepath ? { name: p.filepath.split(/[\\/]/).pop(), path: p.filepath } : app.droppedFile ?? null);
  op('drop_blend_file', 'Handle Dropped File', '끌어다 놓은 파일 열기', 'open', (p) => {
    const file = dropped(p);
    if (!file) return false;
    const read = async () => (file.text ? { name: file.name, path: file.name, text: await file.text() } : readTextFile(file.path));
    const bytes = async () => (file.arrayBuffer ? new Uint8Array(await file.arrayBuffer()) : tools.readBytes(file.path));
    const bad = (error) => showError(t('Could not open the file', '파일을 열 수 없습니다'), error?.message ?? error);
    const own = ext(file.name) === 'my3d';
    openMenu([
      { heading: file.name },
      ...(own ? [{ label: t('Open', '열기'), icon: 'open', testid: 'drop-open', onClick: () => app.confirmDiscard().then(async (go) => { if (go) await loadProjectText(app, await read()); }).catch(bad) }] : []),
      { label: t('Append Its Objects', '오브젝트 추가하기'), icon: 'import', testid: 'drop-append', onClick: () => bytes().then((b) => tools.appendFile(file.name, b)).catch(bad) },
    ], app.pointer.x, app.pointer.y);
    return true;
  }, [PATH]);
  op('drop_import_file', 'Drop to Import File', '끌어다 놓은 파일 가져오기', 'import', (p) => {
    const files = p.files?.length ? p.files.map((f) => (typeof f === 'string' ? f : f.name)).map((name) => (p.directory ? `${p.directory.replace(/[\\/]$/, '')}/${name}` : name)) : null;
    if (!files) { const f = app.droppedFile; if (!f) return false; app.importDropped(f, [f]); return true; }
    (async () => { for (const path of files) { const b = await tools.readBytes(path); const name = path.split(/[\\/]/).pop(); await app.importDropped(new File([b], name)); } })().catch((error) => showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error));
    return true;
  }, [given('directory', ''), { name: 'files', type: 'any', def: () => [], hidden: true }]);
  void deserialize; void ctx;
}
