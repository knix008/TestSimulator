// Python scripting in the main window: the host's view of the program (documents, selection, 3D view, files),
// the console's Python mode (multi-line input, history, Tab completion), the macro editor, the macro list and
// its folder, macro buttons on the toolbar, and the add-on scripts run at start (Gui.addCommand /
// Gui.addWorkbench). Python itself (Pyodide in a worker) starts the first time a script runs.
import { PythonClient } from './client.js';
import { InlinePythonClient, pythonRuntimeKind } from './inline.js';
import { createPyHost } from './host.js';
import { highlightHtml, needsMore, nextIndent, wordAtEnd, commonPrefix, scriptLanguage } from './syntax.js';
import { COMMANDS, defineCommand, defineWorkbench, workbench } from '../wb/registry.js';
import { STD_TOOLBARS } from '../wb/std.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import * as native from '../platform/native.js';
import { ensureScriptPackages, packageBase } from '../platform/packages-runtime.js';
import { scriptImports } from '../domain/packages.js';
import '../styles-python.css';

/** Extensions offered by the macro file dialogs (Python, the macro-file filter, JavaScript). */
const MACRO_EXTENSIONS = ['py', 'FCMacro', 'js'];
const STORE_KEY = 'myopencad.python.store.v1';
const HISTORY_KEY = 'myopencad.python.history.v1';
const UNIT = '    ';
const VIEW_COMMANDS = { iso: 'view.iso', dimetric: 'view.dimetric', trimetric: 'view.trimetric', front: 'view.front', back: 'view.rear', top: 'view.top', bottom: 'view.bottom', right: 'view.right', left: 'view.left', fit: 'view.fit' };
const STAGES = { runtime: 1, modules: 2, ready: 3 };

const baseName = (p) => String(p ?? '').split(/[\\/]/).pop();
const dirName = (p) => { const s = String(p ?? ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i > 0 ? s.slice(0, i) : ''; };
const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromBase64 = (b64) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

/** Scripts kept in the browser (the web version has no folders): { macros: { name: text }, addons: { name: text } }. */
function loadStore() {
  try { const v = JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? '{}'); return { macros: v.macros ?? {}, addons: v.addons ?? {} }; } catch { return { macros: {}, addons: {} }; }
}
const saveStore = (store) => { try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* full */ } };
const storePath = (kind, name) => `browser:${kind}/${name}`;
const parseStorePath = (p) => { const m = /^browser:(macros|addons)\/(.+)$/.exec(String(p)); return m ? { kind: m[1], name: m[2] } : null; };

/**
 * api: the app's API (app.js); deps: what the app keeps to itself — { activeTab, activate, openPath, openData,
 * save, showBottom, renderToolbar, renderToolbarState }.
 */
export function createAppPython(api, deps) {
  const state = api.state;
  const desktop = native.isDesktop();
  const tr = (ko, en) => (api.lang() === 'ko' ? ko : en);
  const files = new Map(); // the web version's files written by scripts (exports, saved documents)
  const pyCommands = new Map(); // add-on commands: name → command id
  let refreshTimer = 0;
  let addonGeneration = 0; // the Python (client.generation) the add-on scripts last ran in
  let addonRuns = 0;       // times the add-on scripts ran (tests: a restart must not run them unasked)
  let muted = 0;           // printed lines are not shown (add-on scripts run again quietly)
  const managedAddons = new Map(); // the add-on manager's enabled workbench scripts (trusted there): key → { name, text, filename }
  let draft = '';
  let history = [];
  try { history = JSON.parse(globalThis.localStorage?.getItem(HISTORY_KEY) ?? '[]').filter((x) => typeof x === 'string').slice(-200); } catch { history = []; }
  let historyAt = history.length;

  const out = (text, kind = 'result') => {
    const s = String(text ?? '').replace(/\n+$/, '');
    if (s) api.report(s, kind, { console: true });
  };
  const tabOf = (doc) => state.docs.find((t) => t.doc === doc) ?? null;
  const settings = () => state.settings;
  const mode = () => (settings().consoleLanguage === 'python' ? 'python' : 'js');

  // ───────────────────────── the program, as the host sees it

  async function readFile(path, binary = false) {
    const stored = parseStorePath(path);
    if (stored) { const text = loadStore()[stored.kind][stored.name]; if (text == null) throw new Error(`no file ${path}`); return text; }
    if (!desktop) {
      if (!files.has(path)) throw new Error(tr(`파일이 없습니다: ${path} (웹 판은 스크립트가 쓴 파일만 읽습니다)`, `No file ${path} (the web version reads only files that scripts wrote)`));
      const v = files.get(path);
      return binary ? (typeof v === 'string' ? new TextEncoder().encode(v) : v) : (typeof v === 'string' ? v : new TextDecoder().decode(v));
    }
    if (binary) return fromBase64(await native.readBase64File(path, `py-${Date.now()}`));
    return native.readTextFile(path, `py-${Date.now()}`);
  }

  async function writeFile(path, data) {
    const stored = parseStorePath(path);
    if (stored) { const s = loadStore(); s[stored.kind][stored.name] = typeof data === 'string' ? data : new TextDecoder().decode(data); saveStore(s); return path; }
    if (!desktop) { files.set(path, data); return path; }
    if (typeof data === 'string') await native.writeTextFile(path, data, `py-${Date.now()}`);
    else await native.writeBase64File(path, toBase64(data instanceof Uint8Array ? data : new Uint8Array(data)), `py-${Date.now()}`);
    return path;
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = 0; refreshNow(); }, 40);
  }
  function refreshNow() {
    try { api.syncScene(); api.renderPanels(); } catch { /* no view yet */ }
  }

  function workbenchId(name) {
    const text = String(name ?? '');
    if (workbench(text)) return text;
    if (workbench(`py.${text}`)) return `py.${text}`;
    const plain = text.replace(/Workbench$/, '').toLowerCase();
    return workbench(plain) ? plain : null;
  }

  const env = {
    debugPause: (info) => debugPause(info),
    kernel: () => api.kernel(),
    documents: () => state.docs.map((t) => t.doc),
    activeDoc: () => deps.activeTab()?.doc ?? null,
    newDocument: async (name) => {
      const tab = api.newDocument();
      if (name) { tab.doc.label = String(name); tab.name = String(name); api.renderAll(); }
      return tab.doc;
    },
    openDocument: async (path) => {
      const tab = desktop ? await deps.openPath(path, { quiet: true }) : await deps.openData(baseName(path), await readFile(path, false));
      if (!tab) throw new Error(tr(`열 수 없습니다: ${path}`, `Could not open ${path}`));
      return tab.doc;
    },
    closeDocument: async (doc) => { const tab = tabOf(doc); if (tab) await api.closeDoc(tab, { force: true }); },
    setActiveDocument: (doc) => { const tab = tabOf(doc); if (tab && (state.active !== tab.id || state.showStart)) deps.activate(tab.id); },
    saveDocument: async (doc, path) => {
      const tab = tabOf(doc);
      if (path) {
        await writeFile(path, JSON.stringify(doc.toJSON(), null, 1));
        if (tab && desktop) { tab.path = path; tab.name = baseName(path); tab.dirty = false; api.renderAll(); }
        return path;
      }
      if (!tab) throw new Error('the document has no window');
      if (state.active !== tab.id) deps.activate(tab.id);
      await deps.save();
      return tab.path ?? tab.name ?? doc.label;
    },
    recompute: async (doc) => {
      const tab = deps.activeTab();
      if (tab?.doc === doc && !state.showStart) return api.recompute();
      return doc.recompute({ kernel: doc.kernel });
    },
    selection: () => state.selection,
    select: (list) => api.select(list),
    view: async (action, args = {}) => {
      if (VIEW_COMMANDS[action]) { await api.run(VIEW_COMMANDS[action]); return null; }
      if (action === 'camera') { api.updateSettings({ perspectiveView: /persp/i.test(String(args.kind ?? '')) }); return null; }
      if (action === 'cameraType') return settings().perspectiveView ? 'Perspective' : 'Orthographic';
      if (action === 'redraw') { refreshNow(); return null; }
      if (action === 'saveImage') {
        const vp = api.viewport;
        if (!vp) throw new Error(tr('3D 보기가 없습니다.', 'There is no 3D view.'));
        const url = vp.captureUrl(Math.max(16, Number(args.width) || 1600), Math.max(16, Number(args.height) || 1100));
        return writeFile(args.path, fromBase64(url.split(',')[1] ?? ''));
      }
      throw new Error(`unknown view action ${action}`);
    },
    runCommand: async (id) => { await api.run(id); },
    commandIds: () => [...COMMANDS.keys()],
    print: (text, kind) => out(text, kind === 'error' ? 'error' : kind === 'warning' ? 'warning' : 'result'),
    readFile,
    writeFile,
    defineCommand: (spec) => addCommand(spec),
    defineWorkbench: (spec) => addWorkbench(spec),
    activateWorkbench: (name) => { const id = workbenchId(name); if (!id) throw new Error(`no workbench ${name}`); api.setWorkbench(id); return id; },
    refresh: () => scheduleRefresh(),
    language: () => api.lang(),
  };

  const host = createPyHost(env);
  const clientOptions = {
    host,
    packageBaseUrl: packageBase(),
    version: api.version(),
    macroDir: settings().macroFolder || '',
    onOutput: (text, stream) => { if (!muted || stream === 'stderr') out(text, stream === 'stderr' ? 'error' : 'result'); },
    onStage: (stage) => { if (STAGES[stage]) api.popups.post('progress', { type: 'progress', done: STAGES[stage], total: 3 }); },
  };
  // A worker where the engine lets Python wait there (stack switching or a shared buffer), else the main
  // thread (WebKit on macOS and Linux: src/py/inline.js).
  const makeClient = (kind) => {
    addonGeneration = -1; // a new Python: no add-on script has run in it
    return kind === 'inline' ? new InlinePythonClient(clientOptions) : new PythonClient(clientOptions);
  };
  let client = makeClient(pythonRuntimeKind());
  /** Before a start: the runtime the engine (or the test switch) asks for now. */
  function pickRuntime() {
    if (client.started || client.busy) return;
    const kind = pythonRuntimeKind();
    if ((kind === 'inline') !== Boolean(client.inline)) client = makeClient(kind);
  }

  // ───────────────────────── running

  let startNoted = false;
  let starting = null;
  /** Starts Python once (with the progress popup); every caller waiting meanwhile shares the start. */
  function ensureStarted() {
    if (client.started) return Promise.resolve(true);
    if (!starting) pickRuntime();
    starting ??= startNow().finally(() => { starting = null; });
    return starting;
  }
  async function startNow() {
    api.popups.open('progress', { title: tr('Python 준비 중', 'Starting Python'), name: tr('Python 런타임(Pyodide, WebAssembly)을 불러오는 중… 처음 한 번만 걸립니다.', 'Loading the Python runtime (Pyodide, WebAssembly)… only the first time.') });
    api.popups.post('progress', { type: 'progress', done: 0, total: 3 });
    try {
      await client.start();
      if (!startNoted) { startNoted = true; out(tr('Python 준비됨 — App, Gui, Part, Sketcher, Spreadsheet, Mesh, Draft 모듈을 쓸 수 있습니다.', 'Python is ready — the App, Gui, Part, Sketcher, Spreadsheet, Mesh and Draft modules are available.'), 'result'); }
      return true;
    } catch (error) {
      const text = error?.message === 'python.noStackSwitching'
        ? tr('이 환경에서는 Python 스크립트를 실행할 수 없습니다: WebAssembly 스택 전환(JSPI)이 없습니다. Windows 판이나 최신 Chromium 계열 브라우저에서 사용하세요.', 'Python scripts cannot run here: this engine has no WebAssembly stack switching (JSPI). Use the Windows version or a current Chromium-based browser.')
        : tr(`Python을 시작할 수 없습니다: ${error?.message ?? error}`, `Python could not start: ${error?.message ?? error}`);
      out(text, 'error');
      api.notify('error', text);
      return false;
    } finally {
      api.popups.close('progress');
    }
  }

  /** Runs Python source. mode 'console' prints the last expression's value; fresh: a namespace of its own. */
  async function run(code, { filename = '<console>', mode: how = 'exec', fresh = false, debug = null } = {}) {
    if (!(await ensureStarted())) return { ok: false };
    // Add-on scripts are not run again here (after Stop): their commands run them when one is used.
    const dir = settings().macroFolder || '';
    if (client.macroDir !== dir) client.configure(dir).catch(() => {});
    // The packages it imports (numpy …): installed first when missing (desktop), then loaded.
    if (scriptImports(code).length) {
      const needed = await ensureScriptPackages(api, code, (kind, text) => out(text, kind));
      if (!needed) return { ok: false };
      if (needed.length) try { await client.loadPackages(code); } catch (error) { out(tr(`패키지를 불러오지 못했습니다: ${error?.message ?? error}`, `The packages could not be loaded: ${error?.message ?? error}`), 'error'); return { ok: false }; }
    }
    const job = client.run(code, { filename, mode: how, fresh, debug });
    setTimeout(() => deps.renderToolbarState(), 0);
    const r = await job;
    deps.renderToolbarState();
    if (r?.stopped) out(tr('스크립트를 멈췄습니다.', 'The script was stopped.'), 'error');
    else if (r && !r.ok && r.error) out(r.error, 'error');
    refreshNow();
    return r;
  }

  /** Runs a macro file's text in its language (Python or JavaScript). */
  async function runSource(name, text, { path = null } = {}) {
    out(tr(`매크로 실행: ${name}`, `Running macro ${name}`), 'input');
    // Macro › Recent macros: the files run last, newest first.
    if (path && !String(path).startsWith('<')) api.updateSettings({ recentMacros: [path, ...(settings().recentMacros ?? []).filter((p) => p !== path)].slice(0, 10) }, { quiet: true });
    deps.showBottom('console');
    if (scriptLanguage(name) === 'js') { await api.runScript(text, { echo: false }); return { ok: true }; }
    return run(text, { filename: path ?? name, mode: 'exec', fresh: true });
  }

  function stop() {
    const was = client.stop();
    deps.renderToolbarState();
    if (was) api.notify('info', tr('스크립트를 멈췄습니다. 다음 실행 때 Python을 다시 시작합니다.', 'The script was stopped. Python starts again on the next run.'));
    return was;
  }

  /** Lets the current Python go; the next use starts a new one (in the runtime the engine asks for then). */
  function restart() {
    client.stop();
    client.kill();
    client = makeClient(pythonRuntimeKind());
    deps.renderToolbarState();
  }

  // ───────────────────────── the console

  function consoleHtml() {
    const py = mode() === 'python';
    const lang = `<button class="console-lang ${py ? 'py' : ''}" data-console-lang title="${escapeHtml(tr('콘솔 언어 바꾸기: JavaScript ↔ Python', 'Switch the console language: JavaScript ↔ Python'))}">${icon(py ? 'pyConsole' : 'console')}<span>${py ? 'Python' : 'JS'}</span></button>`;
    if (!py) {
      return `<div class="console"><div class="report-list console-out" id="report-list"></div><div class="console-line">${lang}<span class="console-prompt">&gt;&gt;&gt;</span><input class="console-input" data-console-input spellcheck="false" autocomplete="off" placeholder="${escapeHtml(tr("JavaScript — 예: app.create('part.box') · doc.list() · R.makeSphere(5)", "JavaScript — e.g. app.create('part.box') · doc.list() · R.makeSphere(5)"))}" /></div></div>`;
    }
    const rows = Math.min(6, draft.split('\n').length);
    return `<div class="console"><div class="report-list console-out" id="report-list"></div><div class="console-line">${lang}<span class="console-prompt" data-py-prompt>${draft.includes('\n') ? '...' : '&gt;&gt;&gt;'}</span><textarea class="console-input" data-console-input data-py-input rows="${rows}" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" placeholder="${escapeHtml(tr('Python — 예: import Part · Part.show(Part.makeBox(10, 10, 10)) · Tab 완성, Shift+Enter 줄 추가', 'Python — e.g. import Part · Part.show(Part.makeBox(10, 10, 10)) · Tab completes, Shift+Enter adds a line'))}">${escapeHtml(draft)}</textarea></div></div>`;
  }

  function sizeInput(el) {
    el.rows = Math.min(6, el.value.split('\n').length);
    const prompt = el.parentElement?.querySelector('[data-py-prompt]');
    if (prompt) prompt.textContent = el.value.includes('\n') ? '...' : '>>>';
  }

  function insertAtCaret(el, text) {
    const a = el.selectionStart; const b = el.selectionEnd;
    el.value = el.value.slice(0, a) + text + el.value.slice(b);
    el.selectionStart = el.selectionEnd = a + text.length;
    draft = el.value;
    sizeInput(el);
  }

  function submit(el, code) {
    el.value = ''; draft = ''; sizeInput(el);
    const lines = code.replace(/\s+$/, '').split('\n');
    out(lines.map((l, i) => `${i ? '...' : '>>>'} ${l}`).join('\n'), 'input');
    if (code.trim()) {
      if (history.at(-1) !== code.replace(/\s+$/, '')) history.push(code.replace(/\s+$/, ''));
      history = history.slice(-200);
      try { globalThis.localStorage?.setItem(HISTORY_KEY, JSON.stringify(history)); } catch { /* full */ }
    }
    historyAt = history.length;
    if (!code.trim()) return;
    run(code, { mode: 'console' });
  }

  async function complete(el) {
    const before = el.value.slice(0, el.selectionStart);
    const word = wordAtEnd(before);
    if (!word) { insertAtCaret(el, UNIT); return; }
    if (!(await ensureStarted())) return;
    let list = [];
    try { list = await client.complete(before); } catch { list = []; }
    if (!Array.isArray(list) || !list.length) return;
    const common = list.length === 1 ? list[0] : commonPrefix(list);
    if (common.length > word.length) {
      const at = el.selectionStart;
      el.value = el.value.slice(0, at - word.length) + common + el.value.slice(at);
      el.selectionStart = el.selectionEnd = at - word.length + common.length;
      draft = el.value;
    } else if (list.length > 1) {
      out(list.slice(0, 80).map((s) => s.split('.').pop()).join('  '), 'result');
    }
  }

  /** The Python console's keys; true when the key was handled here (the app's JavaScript console then does nothing). */
  function consoleKey(event, el) {
    if (mode() !== 'python' || !el.matches?.('[data-py-input]')) return false;
    const k = event.key;
    if (k === 'Enter') {
      event.preventDefault();
      const value = el.value;
      if (event.ctrlKey || event.metaKey) { submit(el, value); return true; }
      if (event.shiftKey || (el.selectionStart === value.length && needsMore(value))) {
        const line = value.slice(0, el.selectionStart).split('\n').at(-1);
        insertAtCaret(el, `\n${nextIndent(line, UNIT)}`);
        return true;
      }
      submit(el, value);
      return true;
    }
    if (k === 'Tab' && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const before = el.value.slice(0, el.selectionStart);
      if (event.shiftKey || !before.trim() || /\s$/.test(before)) { if (!event.shiftKey) insertAtCaret(el, UNIT); return true; }
      complete(el);
      return true;
    }
    if (k === 'ArrowUp' && !el.value.slice(0, el.selectionStart).includes('\n') && history.length) {
      event.preventDefault();
      historyAt = Math.max(0, historyAt - 1);
      el.value = history[historyAt] ?? ''; draft = el.value; sizeInput(el);
      return true;
    }
    if (k === 'ArrowDown' && !el.value.slice(el.selectionEnd).includes('\n')) {
      event.preventDefault();
      historyAt = Math.min(history.length, historyAt + 1);
      el.value = history[historyAt] ?? ''; draft = el.value; sizeInput(el);
      return true;
    }
    if (k === 'Escape' && el.value) { event.preventDefault(); el.value = ''; draft = ''; sizeInput(el); return true; }
    if (k === 'c' && event.ctrlKey && el.selectionStart === el.selectionEnd && client.busy) { event.preventDefault(); stop(); return true; }
    return true;
  }

  function setConsoleLanguage(language) {
    if (mode() !== language) api.updateSettings({ consoleLanguage: language });
    deps.showBottom('console');
    setTimeout(() => { const el = document.querySelector('[data-console-input]'); el?.focus(); if (el) el.selectionStart = el.selectionEnd = el.value.length; }, 30);
  }

  function openConsole() { setConsoleLanguage('python'); }

  document.addEventListener('click', (event) => {
    if (event.target.closest?.('[data-console-lang]')) setConsoleLanguage(mode() === 'python' ? 'js' : 'python');
  });
  document.addEventListener('input', (event) => { if (event.target.matches?.('[data-py-input]')) { draft = event.target.value; sizeInput(event.target); } });

  // ───────────────────────── script folders (desktop) and the browser store (web)

  const folderOf = (kind) => (kind === 'macros' ? settings().macroFolder : settings().initFolder) || '';

  async function listScripts(kind) {
    if (!desktop) return Object.keys(loadStore()[kind]).sort((a, b) => a.localeCompare(b)).map((name) => ({ name, path: storePath(kind, name) }));
    const dir = folderOf(kind);
    if (!dir) return [];
    const exts = kind === 'addons' ? ['py'] : MACRO_EXTENSIONS;
    const paths = await native.invoke('list_files', { dir, extensions: exts }).catch(() => []);
    return paths.map((p) => ({ name: p.slice(dir.length).replace(/^[\\/]/, ''), path: p }));
  }

  async function chooseFolder(kind) {
    if (!desktop) return null;
    const dir = await native.chooseFolder(folderOf(kind) || settings().lastDirectory || undefined);
    if (!dir) return null;
    api.updateSettings(kind === 'macros' ? { macroFolder: dir } : { initFolder: dir }, { quiet: true });
    if (kind === 'macros') client.configure(dir).catch(() => {});
    return dir;
  }

  /** The first run from a folder (or the browser store) asks; the answer is remembered. */
  async function trusted(key, label) {
    if ((settings().trustedScriptFolders ?? []).includes(key)) return true;
    const choice = await api.ask({
      icon: 'warning', title: tr('스크립트 실행 확인', 'Run scripts?'),
      message: tr(`'${label}'의 스크립트를 처음 실행합니다. 스크립트는 문서와 파일을 바꿀 수 있습니다. 믿을 수 있는 곳일 때만 실행하세요.`, `Scripts from '${label}' are about to run for the first time. Scripts can change documents and files; run them only when you trust where they came from.`),
      buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'trust', label: tr('믿고 실행', 'Trust and run'), icon: 'check', primary: true }],
    });
    if (choice !== 'trust') return false;
    api.updateSettings({ trustedScriptFolders: [...(settings().trustedScriptFolders ?? []), key] }, { quiet: true });
    return true;
  }
  const trustKey = (path) => (parseStorePath(path) ? `browser:${parseStorePath(path).kind}` : dirName(path));
  const trustLabel = (path) => (parseStorePath(path) ? tr('브라우저 저장소', 'browser storage') : dirName(path));

  async function runMacroPath(path, { ask = true } = {}) {
    try {
      if (ask && !(await trusted(trustKey(path), trustLabel(path)))) return null;
      const text = await readFile(path, false);
      return runSource(baseName(path), text, { path });
    } catch (error) {
      api.notify('error', tr(`매크로를 실행할 수 없습니다: ${error?.message ?? error}`, `Could not run the macro: ${error?.message ?? error}`));
      return null;
    }
  }

  // ───────────────────────── add-ons: commands and workbenches made by scripts

  function addCommand(spec) {
    const name = String(spec?.name ?? '').trim();
    if (!name) throw new Error('a command needs a name');
    const id = `py.${name}`;
    const label = spec.menuText || name;
    defineCommand(id, {
      icon: 'pyCommand', ko: label, en: label, tipKo: spec.toolTip || `Python 명령 ${name}`, tipEn: spec.toolTip || `Python command ${name}`,
      run: async () => {
        if (!(await ensureStarted())) return;
        // A new Python (after Stop) does not know the command yet: the add-on scripts run again once, quietly.
        if (addonGeneration !== client.generation) await loadAddons({ quiet: true, silent: true });
        const r = await client.invoke(name);
        if (r && !r.ok && r.error) out(r.error, 'error');
        refreshNow();
      },
    });
    pyCommands.set(name, id);
    scheduleRefresh();
    return id;
  }

  function itemId(name) {
    const n = String(name);
    if (n === 'Separator' || n === '-' || n === 'Std_Separator') return '-';
    if (pyCommands.has(n)) return pyCommands.get(n);
    try { return host.ops['gui.commandId']({ name: n }); } catch { return null; }
  }

  function addWorkbench(spec) {
    const name = String(spec?.name ?? '').trim();
    if (!name) throw new Error('a workbench needs a name');
    const id = `py.${name}`;
    const label = spec.menuText || name;
    const items = (list) => (list ?? []).map(itemId).filter((x) => x === '-' || (x && COMMANDS.has(x)));
    defineWorkbench(id, {
      icon: 'pyWorkbench', ko: label, en: label, tipKo: spec.toolTip || label, tipEn: spec.toolTip || label, order: 500,
      toolbars: (spec.toolbars ?? []).map((t, i) => ({ id: `${id}.t${i}`, ko: t.name, en: t.name, items: items(t.items).filter((x, j, a) => x !== '-' || (j > 0 && a[j - 1] !== '-')) })),
      menus: (spec.menus ?? []).map((m, i) => ({ id: `${id}.m${i}`, ko: m.name, en: m.name, items: items(m.items) })),
    });
    setTimeout(() => api.renderAll(), 0);
    return id;
  }

  /**
   * Runs every add-on script (the init folder, or the browser store on the web). silent: what they print is not
   * shown (errors are). Running them again is harmless: Gui.addCommand / Gui.addWorkbench replace what has the
   * same name.
   */
  async function loadAddons({ quiet = false, ask = true, silent = false } = {}) {
    const list = (await listScripts('addons')).filter((s) => /\.py$/i.test(s.name));
    const managed = [...managedAddons.values()];
    if (!list.length && !managed.length) { if (!quiet) api.notify('info', tr('실행할 추가 기능 스크립트가 없습니다.', 'There are no add-on scripts to run.')); return 0; }
    const key = desktop ? folderOf('addons') : 'browser:addons';
    if (list.length && ask && !(await trusted(key, desktop ? key : tr('브라우저 저장소', 'browser storage')))) { if (!managed.length) return 0; list.length = 0; }
    if (!(await ensureStarted())) return 0;
    addonGeneration = client.generation;
    addonRuns++;
    let ran = 0;
    if (silent) muted++;
    try {
      for (const s of list) {
        let text;
        try { text = await readFile(s.path, false); } catch (error) { out(`${s.name}: ${error?.message ?? error}`, 'error'); continue; }
        const r = await client.run(text, { filename: s.path, mode: 'exec', fresh: true });
        if (r && !r.ok && r.error) out(`${s.name}\n${r.error}`, 'error'); else ran++;
      }
      // Workbenches installed with the add-on manager (enabled ones).
      for (const m of managed) {
        const r = await client.run(m.text, { filename: m.filename, mode: 'exec', fresh: true });
        if (r && !r.ok && r.error) out(`${m.name}\n${r.error}`, 'error'); else ran++;
      }
    } finally {
      if (silent) muted--;
    }
    if (!quiet) out(tr(`추가 기능 스크립트 ${ran}/${list.length + managed.length}개를 실행했습니다.`, `Ran ${ran} of ${list.length + managed.length} add-on scripts.`), 'result');
    refreshNow();
    return ran;
  }

  /** At start: the add-on scripts, when there are any (Python starts only then). */
  async function startup() {
    syncMacroButtons();
    try {
      const list = await listScripts('addons');
      if (list.some((s) => /\.py$/i.test(s.name)) || managedAddons.size) await loadAddons({ quiet: true });
    } catch (error) { out(String(error?.message ?? error), 'error'); }
  }

  // ───────────────────────── macro buttons on the toolbar

  function syncMacroButtons() {
    for (const id of [...COMMANDS.keys()]) if (id.startsWith('macro.user.')) COMMANDS.delete(id);
    const list = settings().macroButtons ?? [];
    list.forEach((b, i) => defineCommand(`macro.user.${i}`, {
      icon: 'macroUser', ko: b.label, en: b.label, tipKo: `매크로 실행: ${b.path.replace(/^browser:macros\//, '')}`, tipEn: `Runs the macro ${b.path.replace(/^browser:macros\//, '')}`,
      run: () => runMacroPath(b.path),
    }));
    const at = STD_TOOLBARS.findIndex((t) => t.id === 'std.macros');
    if (at >= 0) STD_TOOLBARS.splice(at, 1);
    if (list.length) STD_TOOLBARS.push({ id: 'std.macros', ko: '매크로', en: 'Macros', items: list.map((_, i) => `macro.user.${i}`) });
    deps.renderToolbar();
  }

  async function addButtonFor(path) {
    const label = await api.prompt({ title: tr('매크로 단추', 'Macro button'), label: tr('단추 이름', 'Button name'), value: baseName(path).replace(/\.[^.]+$/, '') });
    if (!label) return;
    const list = (settings().macroButtons ?? []).filter((b) => b.path !== path);
    api.updateSettings({ macroButtons: [...list, { path, label: String(label) }] }, { quiet: true });
    syncMacroButtons();
    api.notify('success', tr(`도구 모음에 '${label}' 단추를 넣었습니다.`, `Added the '${label}' button to the toolbar.`));
  }

  function removeButton(path) {
    api.updateSettings({ macroButtons: (settings().macroButtons ?? []).filter((b) => b.path !== path) }, { quiet: true });
    syncMacroButtons();
  }

  async function addMacroButton() {
    if (!desktop) { openMacroList(); return; }
    const [path] = await native.chooseFiles(folderOf('macros') || settings().lastDirectory, [{ name: tr('매크로', 'Macros'), extensions: MACRO_EXTENSIONS }], false);
    if (path) await addButtonFor(path);
  }

  // ───────────────────────── dialogs (in the window)

  let overlay = null;
  function openOverlay(html, { small = false, onClick, onKey } = {}) {
    closeOverlay();
    overlay = document.createElement('div');
    overlay.className = 'py-overlay';
    overlay.innerHTML = `<div class="py-dialog ${small ? 'small' : ''}" role="dialog">${html}</div>`;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeOverlay(); else onClick?.(e); });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); closeOverlay(); } else onKey?.(e); });
    document.body.append(overlay);
    return overlay;
  }
  // Closing the editor while the debugger waits at a line ends that run (else the script would wait for ever).
  function closeOverlay() { if (dbg.resolve) debugAnswer('stop'); overlay?.remove(); overlay = null; }
  const btn = (act, ico, ko, en, cls = '') => `<button class="py-btn ${cls}" data-py-act="${act}" title="${escapeHtml(tr(ko, en))}">${icon(ico)}<span>${escapeHtml(tr(ko, en))}</span></button>`;
  const closeBtn = () => `<button class="py-btn py-close" data-py-act="close" title="${escapeHtml(tr('닫기', 'Close'))}">${icon('close')}</button>`;

  // ── the macro list

  async function openMacroList() {
    const list = await listScripts('macros');
    const buttons = new Set((settings().macroButtons ?? []).map((b) => b.path));
    const folder = desktop ? folderOf('macros') : '';
    const rows = list.map((s) => `<div class="py-row" data-path="${escapeHtml(s.path)}">${icon(scriptLanguage(s.name) === 'js' ? 'code' : 'pyConsole')}<span class="py-name" title="${escapeHtml(s.path)}">${escapeHtml(s.name)}</span>
      ${btn('run', 'play', '실행', 'Run')}${btn('edit', 'edit', '편집', 'Edit')}${buttons.has(s.path) ? btn('unbutton', 'pyToolbarButton', '단추 빼기', 'Remove button') : btn('button', 'pyToolbarButton', '단추로', 'As button')}${btn('delete', 'trash', '삭제', 'Delete')}</div>`).join('');
    const empty = `<div class="py-empty">${escapeHtml(desktop && !folder ? tr('매크로 폴더를 고르세요.', 'Choose a macro folder.') : tr('매크로가 없습니다. 새로 만들거나 매크로를 기록하세요.', 'No macros yet. Make a new one or record one.'))}</div>`;
    openOverlay(`
      <div class="py-head"><span class="py-title">${icon('pyMacros')}<span>${escapeHtml(tr('매크로', 'Macros'))}</span></span>${closeBtn()}</div>
      <div class="py-folder">${icon('folder')}<span title="${escapeHtml(folder)}">${escapeHtml(desktop ? folder || tr('(폴더 없음)', '(no folder)') : tr('브라우저 저장소 (이 브라우저에만 보관)', 'Browser storage (kept in this browser only)'))}</span></div>
      <div class="py-tools">${desktop ? btn('folder', 'folderOpen', '폴더 고르기…', 'Choose folder…') : btn('import', 'folderOpen', '파일 가져오기…', 'Import files…')}${btn('new', 'fileNew', '새 매크로', 'New macro')}${btn('refresh', 'refresh', '새로 고침', 'Refresh')}</div>
      <div class="py-list">${rows || empty}</div>`, {
      small: true,
      onClick: async (e) => {
        const b = e.target.closest('[data-py-act]');
        if (!b) return;
        const path = b.closest('[data-path]')?.dataset.path;
        const act = b.dataset.pyAct;
        if (act === 'close') closeOverlay();
        else if (act === 'folder') { if (await chooseFolder('macros')) openMacroList(); }
        else if (act === 'refresh') openMacroList();
        else if (act === 'new') openEditor({ text: '', name: null, path: null, language: 'python' });
        else if (act === 'import') {
          const picked = await api.openFiles({ accept: MACRO_EXTENSIONS.map((x) => `.${x}`).join(','), multiple: true });
          const s = loadStore(); for (const f of picked) s.macros[f.name] = f.text(); saveStore(s); openMacroList();
        } else if (act === 'run') { closeOverlay(); await runMacroPath(path); }
        else if (act === 'edit') { const text = await readFile(path, false).catch(() => ''); openEditor({ text, name: baseName(path), path, language: scriptLanguage(path) }); }
        else if (act === 'button') { await addButtonFor(path); openMacroList(); }
        else if (act === 'unbutton') { removeButton(path); openMacroList(); }
        else if (act === 'delete') {
          const choice = await api.ask({ icon: 'trash', title: tr('매크로 삭제', 'Delete macro'), message: tr(`'${baseName(path)}'를 지울까요?`, `Delete '${baseName(path)}'?`), buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'delete', label: tr('삭제', 'Delete'), icon: 'trash', danger: true }] });
          if (choice === 'delete') {
            const p = parseStorePath(path);
            if (p) { const s = loadStore(); delete s[p.kind][p.name]; saveStore(s); } else {
              // Desktop: the program deletes only files inside the macro folder.
              try { await native.deleteMacroFile(folderOf('macros'), path); } catch (error) { api.notify('error', tr(`매크로를 지울 수 없습니다: ${native.errorText(error)}`, `Could not delete the macro: ${native.errorText(error)}`)); return; }
            }
            removeButton(path); openMacroList();
          }
        }
      },
    });
  }

  // ── the add-on dialog

  async function openAddons() {
    const list = await listScripts('addons');
    const folder = desktop ? folderOf('addons') : '';
    const rows = list.map((s) => `<div class="py-row" data-path="${escapeHtml(s.path)}">${icon('pyAddons')}<span class="py-name" title="${escapeHtml(s.path)}">${escapeHtml(s.name)}</span>${btn('edit', 'edit', '편집', 'Edit')}${desktop ? '' : btn('delete', 'trash', '삭제', 'Delete')}</div>`).join('');
    const commands = [...pyCommands.keys()];
    openOverlay(`
      <div class="py-head"><span class="py-title">${icon('pyAddons')}<span>${escapeHtml(tr('추가 기능 스크립트', 'Add-on scripts'))}</span></span>${closeBtn()}</div>
      <div class="py-note">${escapeHtml(tr('이 폴더의 .py 스크립트는 프로그램이 시작할 때 실행됩니다. Gui.addCommand 로 명령을, Gui.addWorkbench 로 워크벤치를 더할 수 있습니다.', 'The .py scripts here run when the program starts. They can add commands with Gui.addCommand and workbenches with Gui.addWorkbench.'))}</div>
      <div class="py-folder">${icon('folder')}<span title="${escapeHtml(folder)}">${escapeHtml(desktop ? folder || tr('(폴더 없음)', '(no folder)') : tr('브라우저 저장소 (이 브라우저에만 보관)', 'Browser storage (kept in this browser only)'))}</span></div>
      <div class="py-tools">${desktop ? btn('folder', 'folderOpen', '폴더 고르기…', 'Choose folder…') : btn('import', 'folderOpen', '스크립트 가져오기…', 'Import scripts…')}${btn('runAll', 'play', '지금 실행', 'Run now')}${btn('refresh', 'refresh', '새로 고침', 'Refresh')}</div>
      <div class="py-list">${rows || `<div class="py-empty">${escapeHtml(tr('추가 기능 스크립트가 없습니다.', 'No add-on scripts.'))}</div>`}</div>
      <div class="py-status"><span>${escapeHtml(tr(`Python 명령 ${commands.length}개`, `${commands.length} Python commands`))}${commands.length ? `: ${escapeHtml(commands.join(', '))}` : ''}</span></div>`, {
      small: true,
      onClick: async (e) => {
        const b = e.target.closest('[data-py-act]');
        if (!b) return;
        const path = b.closest('[data-path]')?.dataset.path;
        const act = b.dataset.pyAct;
        if (act === 'close') closeOverlay();
        else if (act === 'folder') { if (await chooseFolder('addons')) openAddons(); }
        else if (act === 'refresh') openAddons();
        else if (act === 'runAll') { closeOverlay(); deps.showBottom('console'); await loadAddons({ quiet: false }); }
        else if (act === 'import') {
          const picked = await api.openFiles({ accept: '.py', multiple: true });
          const s = loadStore(); for (const f of picked) s.addons[f.name] = f.text(); saveStore(s); openAddons();
        } else if (act === 'edit') { const text = await readFile(path, false).catch(() => ''); openEditor({ text, name: baseName(path), path, language: 'python' }); }
        else if (act === 'delete') { const p = parseStorePath(path); const s = loadStore(); delete s[p.kind][p.name]; saveStore(s); openAddons(); }
      },
    });
  }

  // ── the macro editor

  const NEW_PY = '# A new macro. App: documents, Part: shapes, Gui: the window.\nimport App\nimport Part\n\ndoc = App.ActiveDocument or App.newDocument()\nbox = doc.addObject(\'Part::Box\', \'Box\')\nbox.Length = 20\ndoc.recompute()\n';
  const NEW_JS = "// A new macro. app: the program's API, doc: the active document, R: the geometry kernel\nawait app.create('part.box', { props: { Length: 20 } });\n";
  let editor = null;

  function openEditor({ text = null, name = null, path = null, language = null } = {}) {
    const lang = language ?? mode();
    editor = { name, path, language: lang, dirty: false, breakpoints: new Set() };
    const body = text ?? (lang === 'js' ? state.macroDraft ?? NEW_JS : state.pyDraft ?? NEW_PY);
    const o = openOverlay(`
      <div class="py-head"><span class="py-title">${icon('pyMacros')}<span>${escapeHtml(tr('매크로 편집기', 'Macro editor'))}</span><small data-py-name></small></span>${closeBtn()}</div>
      <div class="py-tools">${btn('new', 'fileNew', '새로', 'New')}${btn('open', 'folderOpen', '열기…', 'Open…')}${btn('save', 'save', '저장', 'Save')}${btn('saveAs', 'saveAs', '다른 이름으로…', 'Save as…')}<span class="py-sep"></span>
        <select class="py-select" data-py-lang title="${escapeHtml(tr('언어', 'Language'))}"><option value="python">Python</option><option value="js">JavaScript</option></select>
        ${btn('run', 'play', '실행 (F5)', 'Run (F5)', 'primary')}${btn('stop', 'pyStop', '멈춤', 'Stop')}<span class="py-sep"></span>
        ${btn('debug', 'macroDebug', '디버그 (F6)', 'Debug (F6)')}${ibtn('stepOver', 'debugStepOver', '다음 줄 (F10)', 'Step over (F10)')}${ibtn('stepInto', 'debugStepInto', '안으로 (F11)', 'Step into (F11)')}${ibtn('stepOut', 'debugStepOut', '밖으로 (Shift+F11)', 'Step out (Shift+F11)')}${ibtn('breakpoint', 'debugBreakpoint', '중단점 (F9)', 'Toggle breakpoint (F9)')}${ibtn('stopDebug', 'debugStop', '디버그 끝 (Shift+F6)', 'Stop debugging (Shift+F6)')}</div>
      <div class="py-body"><div class="py-gutter" title="${escapeHtml(tr('줄 번호를 누르면 중단점을 놓거나 뺍니다', 'Click a line number to set or clear a breakpoint'))}"><div class="py-gutter-in" data-py-gutter></div></div><div class="py-code"><div class="py-curline" data-py-curline hidden></div><pre class="py-hl" aria-hidden="true" data-py-hl></pre><textarea class="py-text" data-py-text spellcheck="false" wrap="off" autocomplete="off" autocapitalize="off"></textarea></div></div>
      <div class="py-vars" data-py-vars hidden></div>
      <div class="py-status"><span data-py-pos></span><span data-py-debug></span><span class="grow"></span><span>${escapeHtml(tr('Tab 들여쓰기 · Ctrl+S 저장 · F5 실행 · F6 디버그 · F9 중단점 · F10/F11 한 줄씩 · Esc 닫기', 'Tab indents · Ctrl+S saves · F5 runs · F6 debugs · F9 breakpoint · F10/F11 steps · Esc closes'))}</span></div>`, {
      onClick: (e) => {
        const b = e.target.closest('[data-py-act]');
        if (b) { editorAction(b.dataset.pyAct); return; }
        const ln = e.target.closest('[data-ln]');
        if (ln) toggleBreakpoint(Number(ln.dataset.ln));
      },
    });
    const ta = o.querySelector('[data-py-text]');
    const hl = o.querySelector('[data-py-hl]');
    const gutter = o.querySelector('[data-py-gutter]');
    const langSel = o.querySelector('[data-py-lang]');
    const pos = o.querySelector('[data-py-pos]');
    editor.ta = ta;
    ta.value = body;
    langSel.value = lang;
    const paint = () => {
      const v = ta.value;
      hl.innerHTML = editor.language === 'python' ? highlightHtml(v) : `${escapeHtml(v)}\n`;
      const n = v.split('\n').length;
      for (const b of [...editor.breakpoints]) if (b > n) editor.breakpoints.delete(b);
      const cur = dbg.paused?.line ?? 0;
      gutter.innerHTML = Array.from({ length: n }, (_, i) => `<div class="ln${editor.breakpoints.has(i + 1) ? ' bp' : ''}${cur === i + 1 ? ' cur' : ''}" data-ln="${i + 1}">${i + 1}</div>`).join('');
      o.querySelector('[data-py-name]').textContent = `${editor.name ?? tr('(새 매크로)', '(new macro)')}${editor.dirty ? ' •' : ''}`;
      sync();
    };
    const sync = () => {
      hl.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
      gutter.style.transform = `translateY(${-ta.scrollTop}px)`;
      const strip = o.querySelector('[data-py-curline]');
      if (strip && dbg.paused) strip.style.transform = `translateY(${(dbg.paused.line - 1) * (parseFloat(getComputedStyle(ta).lineHeight) || 19) - ta.scrollTop}px)`;
    };
    const caret = () => { const before = ta.value.slice(0, ta.selectionStart).split('\n'); pos.textContent = tr(`줄 ${before.length}, 칸 ${before.at(-1).length + 1}`, `Ln ${before.length}, Col ${before.at(-1).length + 1}`); };
    editor.paint = paint;
    ta.addEventListener('input', () => { editor.dirty = true; if (editor.language === 'python') state.pyDraft = ta.value; else state.macroDraft = ta.value; paint(); });
    ta.addEventListener('scroll', sync);
    for (const ev of ['keyup', 'click', 'select']) ta.addEventListener(ev, caret);
    langSel.addEventListener('change', () => { editor.language = langSel.value; paint(); paintDebug(); });
    ta.addEventListener('keydown', (e) => editorKey(e, ta));
    paint(); caret(); paintDebug();
    setTimeout(() => ta.focus(), 0);
  }

  // ── the macro debugger: breakpoints in the editor's gutter, a stop shows its line and variables

  const ibtn = (act, ico, ko, en) => `<button class="py-btn icon-only" data-py-act="${act}" title="${escapeHtml(tr(ko, en))}" aria-label="${escapeHtml(tr(ko, en))}">${icon(ico)}</button>`;
  const dbg = { running: false, paused: null, resolve: null };

  /** A stop of the debugger (the debug.pause call): shows it and waits for continue, a step or stop. */
  function debugPause(info) {
    dbg.paused = { line: Number(info.line) || 0, where: String(info.where ?? ''), vars: info.vars ?? {}, depth: info.depth ?? 1 };
    editor?.paint?.();
    paintDebug();
    if (editor?.ta) {
      // Keep the stopped line in sight.
      const lh = parseFloat(getComputedStyle(editor.ta).lineHeight) || 19;
      const y = (dbg.paused.line - 1) * lh;
      if (y < editor.ta.scrollTop || y > editor.ta.scrollTop + editor.ta.clientHeight - lh * 2) editor.ta.scrollTop = Math.max(0, y - editor.ta.clientHeight / 3);
    }
    deps.renderToolbarState();
    return new Promise((resolve) => { dbg.resolve = resolve; });
  }

  /** Answers the current stop: continue, into, over, out or stop. */
  function debugAnswer(action) {
    const resolve = dbg.resolve;
    if (!resolve) return false;
    dbg.resolve = null; dbg.paused = null;
    editor?.paint?.(); paintDebug();
    resolve({ action, breakpoints: [...(editor?.breakpoints ?? [])] });
    deps.renderToolbarState();
    return true;
  }

  function paintDebug() {
    const o = overlay;
    if (!o || !editor?.ta) return;
    const p = dbg.paused;
    o.dataset.debug = p ? 'paused' : dbg.running ? 'running' : '';
    const strip = o.querySelector('[data-py-curline]');
    if (strip) { strip.hidden = !p; if (p) strip.style.transform = `translateY(${(p.line - 1) * (parseFloat(getComputedStyle(editor.ta).lineHeight) || 19) - editor.ta.scrollTop}px)`; }
    const vars = o.querySelector('[data-py-vars]');
    if (vars) {
      vars.hidden = !p;
      vars.innerHTML = p ? `<div class="py-vars-head">${icon('macroDebug')}<span>${escapeHtml(tr(`${p.line}번 줄에서 멈춤`, `Stopped at line ${p.line}`))}${p.where && p.where !== '<module>' ? ` · ${escapeHtml(p.where)}()` : ''}</span></div><div class="py-vars-grid">${Object.entries(p.vars).map(([k, v]) => `<span class="k">${escapeHtml(k)}</span><span class="v" data-var="${escapeHtml(k)}">${escapeHtml(v)}</span>`).join('') || `<span class="k">${escapeHtml(tr('(변수 없음)', '(no variables)'))}</span><span></span>`}</div>` : '';
    }
    const status = o.querySelector('[data-py-debug]');
    if (status) status.textContent = p ? tr('디버그: 멈춤', 'Debug: paused') : dbg.running ? tr('디버그: 실행 중', 'Debug: running') : '';
    const enable = (act, on) => { const b = o.querySelector(`[data-py-act="${act}"]`); if (b) b.disabled = !on; };
    for (const act of ['stepOver', 'stepInto', 'stepOut']) enable(act, Boolean(p) || (!dbg.running && editor.language === 'python'));
    enable('stopDebug', dbg.running);
    enable('debug', editor.language === 'python' && (!dbg.running || Boolean(p)));
    const d = o.querySelector('[data-py-act="debug"] span');
    if (d) d.textContent = p ? tr('계속 (F6)', 'Continue (F6)') : tr('디버그 (F6)', 'Debug (F6)');
  }

  /** Debugs the editor's Python macro (opening the editor first when it is closed). step: stop at the first line. */
  async function startDebug({ step = false } = {}) {
    if (dbg.paused) return debugAnswer('continue');
    if (dbg.running) return null;
    if (!editor?.ta) openEditor({ language: 'python' });
    const ed = editor;
    if (ed.language !== 'python') { api.notify('info', tr('디버거는 Python 매크로를 실행합니다.', 'The debugger runs Python macros.')); return null; }
    dbg.running = true; paintDebug(); deps.renderToolbarState();
    state.pyDraft = ed.ta.value;
    try {
      return await run(ed.ta.value, { filename: ed.path ?? ed.name ?? '<macro>', mode: 'exec', fresh: true, debug: { breakpoints: [...ed.breakpoints], step } });
    } finally {
      dbg.running = false; dbg.paused = null; dbg.resolve = null;
      editor?.paint?.(); paintDebug(); deps.renderToolbarState();
    }
  }

  /** A step: answers the stop, or starts debugging at the first line when nothing runs. */
  function debugStep(action) {
    if (dbg.paused) return debugAnswer(action);
    if (!dbg.running) return startDebug({ step: true });
    return false;
  }

  function stopDebug() {
    if (dbg.resolve) return debugAnswer('stop');
    if (dbg.running) return stop();
    return false;
  }

  /** Sets or clears a breakpoint at a line (default: the caret's line). → whether it is now set */
  function toggleBreakpoint(line = null) {
    if (!editor?.ta) return false;
    const at = line ?? editor.ta.value.slice(0, editor.ta.selectionStart).split('\n').length;
    const on = !editor.breakpoints.has(at);
    if (on) editor.breakpoints.add(at); else editor.breakpoints.delete(at);
    editor.paint();
    return on;
  }

  function editorKey(e, ta) {
    const { value } = ta; const a = ta.selectionStart; const b = ta.selectionEnd;
    const replace = (from, to, text, caretAt) => { ta.setRangeText(text, from, to, 'end'); if (caretAt != null) ta.selectionStart = ta.selectionEnd = caretAt; ta.dispatchEvent(new Event('input')); };
    if (e.key === 'F5') { e.preventDefault(); editorAction('run'); return; }
    const debugKey = { F6: e.shiftKey ? 'stopDebug' : 'debug', F9: 'breakpoint', F10: 'stepOver', F11: e.shiftKey ? 'stepOut' : 'stepInto' }[e.key];
    if (debugKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); editorAction(debugKey); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); editorAction(e.shiftKey ? 'saveAs' : 'save'); return; }
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a);
      const ind = editor.language === 'python' ? nextIndent(line, UNIT) : /^[ \t]*/.exec(line)[0] + (/[{([]\s*$/.test(line) ? '  ' : '');
      replace(a, b, `\n${ind}`);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = value.lastIndexOf('\n', a - 1) + 1;
      const unit = editor.language === 'python' ? UNIT : '  ';
      if (!e.shiftKey && a === b) { replace(a, b, unit); return; }
      const end = b > a && value[b - 1] === '\n' ? b - 1 : b;
      const block = value.slice(start, end);
      const lines = block.split('\n');
      const next = e.shiftKey ? lines.map((l) => l.replace(new RegExp(`^( {1,${unit.length}}|\\t)`), '')) : lines.map((l) => unit + l);
      ta.setRangeText(next.join('\n'), start, end, 'select');
      ta.dispatchEvent(new Event('input'));
    }
  }

  async function editorAction(act) {
    const ed = editor;
    if (!ed?.ta) return;
    const text = ed.ta.value;
    if (act === 'close') {
      if (ed.dirty && ed.path) {
        const choice = await api.ask({ icon: 'save', title: tr('매크로 편집기', 'Macro editor'), message: tr('변경을 저장할까요?', 'Save the changes?'), buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'discard', label: tr('저장 안 함', "Don't save"), icon: 'trash', danger: true }, { id: 'save', label: tr('저장', 'Save'), icon: 'save', primary: true }] });
        if (choice === 'cancel') return;
        if (choice === 'save' && !(await saveEditor(false))) return;
      }
      if (dbg.running) stopDebug();
      closeOverlay(); editor = null; return;
    }
    if (act === 'new') { ed.ta.value = ed.language === 'js' ? NEW_JS : NEW_PY; ed.name = null; ed.path = null; ed.dirty = false; ed.paint(); return; }
    if (act === 'open') {
      let picked;
      if (desktop) {
        const [path] = await native.chooseFiles(folderOf('macros') || settings().lastDirectory, [{ name: tr('매크로', 'Macros'), extensions: MACRO_EXTENSIONS }], false);
        if (!path) return;
        picked = { name: baseName(path), path, text: await readFile(path, false) };
      } else {
        const [f] = await api.openFiles({ accept: MACRO_EXTENSIONS.map((x) => `.${x}`).join(',') });
        if (!f) return;
        picked = { name: f.name, path: null, text: f.text() };
      }
      ed.ta.value = picked.text; ed.name = picked.name; ed.path = picked.path; ed.language = scriptLanguage(picked.name); ed.dirty = false;
      overlay?.querySelector('[data-py-lang]') && (overlay.querySelector('[data-py-lang]').value = ed.language);
      ed.paint();
      return;
    }
    if (act === 'save') { await saveEditor(false); return; }
    if (act === 'saveAs') { await saveEditor(true); return; }
    if (act === 'stop') { if (dbg.running) stopDebug(); else stop(); return; }
    if (act === 'debug') { startDebug(); return; }
    if (act === 'stepOver') { debugStep('over'); return; }
    if (act === 'stepInto') { debugStep('into'); return; }
    if (act === 'stepOut') { debugStep('out'); return; }
    if (act === 'breakpoint') { toggleBreakpoint(); return; }
    if (act === 'stopDebug') { stopDebug(); return; }
    if (act === 'run') {
      deps.showBottom('console');
      if (ed.language === 'js') { state.macroDraft = text; await api.runScript(text, { echo: false }); }
      else { state.pyDraft = text; await run(text, { filename: ed.path ?? ed.name ?? '<macro>', mode: 'exec', fresh: true }); }
      setTimeout(() => editor?.ta?.focus(), 0);
    }
  }

  async function saveEditor(asNew) {
    const ed = editor;
    const ext = ed.language === 'js' ? 'js' : 'py';
    let path = asNew ? null : ed.path;
    if (!path) {
      if (desktop) {
        const { save } = await import('@tauri-apps/plugin-dialog');
        const dir = folderOf('macros') || settings().lastDirectory || '';
        path = await save({ defaultPath: `${dir ? `${dir}/` : ''}${ed.name ?? `macro.${ext}`}`, filters: [{ name: ed.language === 'js' ? 'JavaScript' : 'Python', extensions: [ext] }] });
      } else {
        const name = await api.prompt({ title: tr('매크로 저장', 'Save macro'), label: tr('이름 (브라우저 저장소)', 'Name (browser storage)'), value: ed.name ?? `macro.${ext}` });
        path = name ? storePath('macros', /\.[A-Za-z]+$/.test(name) ? name : `${name}.${ext}`) : null;
      }
      if (!path) return false;
    }
    try {
      await writeFile(path, ed.ta.value);
      ed.path = path; ed.name = baseName(path).replace(/^browser:macros\//, ''); ed.dirty = false; ed.paint();
      api.notify('success', tr(`저장했습니다: ${ed.name}`, `Saved ${ed.name}`));
      return true;
    } catch (error) {
      api.notify('error', tr(`저장할 수 없습니다: ${error?.message ?? error}`, `Could not save: ${error?.message ?? error}`));
      return false;
    }
  }

  /** Saves a recorded macro: into the macro folder / browser store when there is one, else with a save dialog. */
  async function saveRecorded(text, language) {
    const ext = language === 'js' ? 'js' : 'py';
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (!desktop) {
      const path = storePath('macros', `recorded-${stamp}.${ext}`);
      await writeFile(path, text);
      api.notify('success', tr(`매크로를 브라우저 저장소에 넣었습니다: recorded-${stamp}.${ext} (매크로 › 매크로 목록)`, `Saved the macro to browser storage: recorded-${stamp}.${ext} (Macro › Macros)`));
      return path;
    }
    return null;
  }

  return {
    host,
    get client() { return client; },
    env,
    /** 'worker' or 'inline' (Python on the main thread: no stack switching, src/py/inline.js). */
    runtime: () => (client.inline ? 'inline' : 'worker'),
    addonRuns: () => addonRuns,
    restart,
    busy: () => client.busy,
    started: () => client.started,
    consoleLanguage: mode,
    setConsoleLanguage,
    consoleHtml,
    consoleKey,
    openConsole,
    run,
    runSource,
    runMacroPath,
    stop,
    openEditor,
    /** The macro debugger (Macro › Debug …): state and actions. */
    debug: {
      state: () => ({ running: dbg.running, paused: dbg.paused ? { ...dbg.paused } : null, breakpoints: [...(editor?.breakpoints ?? [])].sort((a, b) => a - b), editor: Boolean(editor?.ta) }),
      start: (opts) => startDebug(opts),
      step: (action) => debugStep(action),
      stop: () => stopDebug(),
      toggleBreakpoint: (line) => toggleBreakpoint(line),
    },
    openMacroList,
    addMacroButton,
    openAddons,
    loadAddons,
    /** The add-on manager's workbench scripts: set (spec { name, text, filename }) or remove (null) one by key. */
    setManagedAddon: (key, spec) => { if (spec) managedAddons.set(key, { filename: `<addon ${key}>`, ...spec }); else managedAddons.delete(key); },
    managedAddons: () => [...managedAddons.keys()],
    startup,
    syncMacroButtons,
    saveRecorded,
    files,
  };
}
