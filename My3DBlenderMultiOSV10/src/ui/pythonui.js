// Which Python runs scripts, and getting CPython. Preferences › Python chooses: Automatic (CPython, installed on first use, and the
// interpreter of this program until then), CPython only, or the interpreter of this program only. On the desktop CPython's core
// is downloaded into the data folder (pyodide.rs) and loaded through my3dpy:; in a browser it comes from Pyodide's CDN. Packages
// that scripts import come with it when they are first imported; other packages go through pip (micropip) and are installed
// again each time CPython starts.
import { createCPython } from '../core/cpython.js';
import { pythonRuntime, setPythonRuntime } from '../core/python.js';
import { invoke, isTauri } from '../platform/native.js';
import { ask } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { button, row, select } from './widgets.js';

export const PYODIDE_VERSION = '314.0.8';
const CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
/** Where the page loads CPython from. */
export function cpythonBase() {
  if (!isTauri) return CDN;
  return /Windows/i.test(navigator.userAgent) ? 'http://my3dpy.localhost/' : 'my3dpy://localhost/';
}

export function registerPythonUI(app) {
  const { settings } = app;
  const mode = () => settings.pythonRuntime ?? 'auto';
  let loading = null;
  let failed = null;
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) fn(); };

  const installedOnDesktop = async () => (await invoke('package_list')).find((p) => p.id === 'python')?.installed ?? false;
  const waitForInstall = () => new Promise((resolve, reject) => {
    const poll = async () => {
      const p = await invoke('package_progress');
      if (p.phase === 'download' || p.phase === 'install') { setTimeout(poll, 250); return; }
      if (p.phase === 'done') resolve(); else reject(new Error(p.error ?? t('the download was stopped', '내려받기가 중지되었습니다')));
    };
    poll();
  });
  const install = async () => {
    app.status(t('Downloading CPython for scripts…', '스크립트용 CPython을 내려받는 중…'));
    try { await invoke('package_install', { id: 'python' }); } catch (error) { if (!/already running/.test(String(error))) throw error; }
    await waitForInstall();
  };

  /** Loads CPython (installing it first on the desktop when it is not there) and makes it run scripts. */
  const start = () => {
    if (pythonRuntime()) return Promise.resolve(pythonRuntime());
    loading ??= (async () => {
      failed = null;
      changed();
      if (isTauri && !(await installedOnDesktop())) await install();
      app.status(t('Starting CPython…', 'CPython을 시작하는 중…'));
      const base = cpythonBase();
      const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs`);
      const pyodide = await loadPyodide({ indexURL: base, packageBaseUrl: base, stdout: () => {}, stderr: () => {} });
      const runtime = createCPython(pyodide);
      const wanted = settings.pythonPackages ?? [];
      if (wanted.length) { try { await runtime.pip.install(wanted); } catch (error) { app.log(`pip: ${error.message ?? error}`, 'error'); } }
      if (mode() !== 'builtin') setPythonRuntime(runtime);
      app.status(t(`${runtime.name} runs scripts`, `${runtime.name} 이(가) 스크립트를 실행합니다`));
      app.log(t(`${runtime.name} (Pyodide ${PYODIDE_VERSION}) is ready`, `${runtime.name} (Pyodide ${PYODIDE_VERSION}) 준비 완료`), 'report');
      return runtime;
    })().catch((error) => {
      failed = String(error?.message ?? error);
      app.log(t(`CPython could not start: ${failed}`, `CPython을 시작하지 못했습니다: ${failed}`), 'error');
      app.status(t('CPython could not start; scripts run on the built-in interpreter', 'CPython을 시작하지 못해 내장 인터프리터로 실행합니다'), true);
      throw error;
    }).finally(() => { loading = null; changed(); });
    return loading;
  };

  // What the script editor, the console and add-ons ask before running Python (scriptops.js, editors/misc.js).
  app.ctx.python = {
    /** Whether `code` has to wait: CPython is wanted and not running yet, or a package it imports is not loaded. */
    pending(code = '') {
      if (mode() === 'builtin') return false;
      const runtime = pythonRuntime();
      if (!runtime) return !failed || mode() === 'cpython';
      return runtime.missing(code).length > 0;
    },
    /** Gets everything `code` needs; with Automatic, a CPython that does not start leaves the built-in interpreter to run it. */
    async prepare(code = '') {
      if (mode() === 'builtin') return;
      try {
        const runtime = await start();
        const loaded = await runtime.prepare(code);
        if (loaded.length) app.log(t(`Loaded ${loaded.join(', ')}`, `${loaded.join(', ')} 불러옴`), 'info');
      } catch (error) {
        if (mode() === 'cpython') throw error;
      }
    },
  };

  const apply = () => {
    if (mode() === 'builtin') { setPythonRuntime(null); return; }
    // Automatic: CPython starts at once when it is already installed (desktop) and otherwise on the first script.
    if (isTauri) installedOnDesktop().then((yes) => { if (yes || mode() === 'cpython') start().catch(() => {}); }).catch(() => {});
    else if (mode() === 'cpython') start().catch(() => {});
  };
  apply();

  /** Preferences › Python. */
  function page() {
    const root = h('div', { className: 'pkg-page', dataset: { testid: 'py-page' } });
    const state = h('span', { className: 'pkg-state', dataset: { testid: 'py-state' } });
    const line = h('div', { className: 'pkg-progress', dataset: { testid: 'py-progress' } });
    const fill = h('div', { className: 'progress-fill' });
    const bar = h('div', { className: 'progress-track pkg-bar' }, fill);
    const go = button('', () => reinstall(), { className: 'primary', testid: 'py-install' });
    const name = h('input', { type: 'text', spellcheck: false, placeholder: t('package name, e.g. scipy or requests==2.32', '패키지 이름, 예: scipy 또는 requests==2.32'), dataset: { testid: 'py-pip-name' } });
    const list = h('div', { className: 'py-list', dataset: { testid: 'py-pip-list' } });
    const pipLine = h('div', { className: 'pkg-progress', dataset: { testid: 'py-pip-progress' } });
    const show = async () => {
      const runtime = pythonRuntime();
      bar.style.display = loading ? '' : 'none';
      bar.classList.toggle('busy', Boolean(loading));
      fill.style.width = '100%';
      const there = isTauri ? await installedOnDesktop().catch(() => false) : true;
      state.textContent = runtime ? `${t('Running', '실행 중')} · ${runtime.name} · Pyodide ${PYODIDE_VERSION}` : loading ? t('Starting…', '시작하는 중…') : failed ? `${t('Failed', '실패')}: ${failed}` : there && isTauri ? t('Installed, not started', '설치됨, 시작 전') : isTauri ? t('Not installed: installed on the first script', '설치되지 않음: 첫 스크립트 때 설치합니다') : t('Loaded from the CDN on the first script', '첫 스크립트 때 CDN에서 불러옵니다');
      state.classList.toggle('missing', !runtime);
      go.textContent = isTauri ? (there ? t('Download and Install Again', '다시 받아 설치') : t('Download and Install', '받아서 설치')) : t('Start CPython', 'CPython 시작');
      go.style.display = loading ? 'none' : '';
      if (!isTauri && runtime) go.style.display = 'none';
      list.replaceChildren();
      if (!runtime) { list.append(h('div', { className: 'note-line' }, t('pip works once CPython runs.', 'pip는 CPython이 실행된 뒤에 쓸 수 있습니다.'))); return; }
      const own = new Set(settings.pythonPackages ?? []);
      for (const p of await runtime.pip.list()) {
        const mine = own.has(p.name) || [...own].some((x) => x.split(/[=<>!~\[ ]/)[0].toLowerCase() === p.name.toLowerCase());
        list.append(h('div', { className: 'py-item', dataset: { testid: `py-pkg-${p.name}` } }, h('span', { className: 'py-name' }, p.name), h('span', { className: 'py-version' }, p.version),
          mine ? button(t('Uninstall', '제거'), () => uninstall(p.name), { testid: `py-uninstall-${p.name}` }) : h('span', { className: 'py-source' }, p.source)));
      }
    };
    const reinstall = async () => {
      if (isTauri) {
        const answer = await ask({ title: 'CPython', message: t('This downloads CPython for scripts from Pyodide\'s CDN, about 13 MB, and puts it in the program\'s data folder. Go on?', 'Pyodide CDN에서 스크립트용 CPython(약 13 MB)을 받아 프로그램 데이터 폴더에 넣습니다. 계속할까요?'), buttons: [['go', t('Download and Install', '받아서 설치'), true], ['no', t('Cancel', '취소')]] });
        if (answer !== 'go') return;
        setPythonRuntime(null);
        line.textContent = t('Downloading…', '내려받는 중…');
        bar.style.display = '';
        bar.classList.add('busy');
        try { await install(); line.textContent = t('Installed. It starts again with the next script.', '설치했습니다. 다음 스크립트 때 다시 시작합니다.'); } catch (error) { line.textContent = `${t('Failed', '실패')}: ${error.message ?? error}`; }
        show();
        return;
      }
      start().then(show, show);
      show();
    };
    const pip = async (verb, names) => {
      const runtime = pythonRuntime();
      if (!runtime) return;
      pipLine.textContent = verb === 'install' ? t(`Installing ${names}…`, `${names} 설치하는 중…`) : t(`Removing ${names}…`, `${names} 제거하는 중…`);
      try {
        await runtime.pip[verb](names);
        const own = new Set(settings.pythonPackages ?? []);
        if (verb === 'install') own.add(names); else for (const x of [...own]) if (x.split(/[=<>!~\[ ]/)[0].toLowerCase() === names.toLowerCase()) own.delete(x);
        settings.pythonPackages = [...own];
        app.saveSettings();
        pipLine.textContent = verb === 'install' ? t(`Installed ${names}.`, `${names} 설치 완료.`) : t(`Removed ${names}. It is gone after CPython starts again.`, `${names} 제거 완료. CPython을 다시 시작하면 사라집니다.`);
      } catch (error) {
        pipLine.textContent = `${t('Failed', '실패')}: ${String(error.message ?? error).split('\n').filter(Boolean).pop()}`;
      }
      show();
    };
    const uninstall = (n) => pip('uninstall', n);
    const add = () => { const n = name.value.trim(); if (n) { name.value = ''; pip('install', n); } };
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') add(); });
    root.append(
      h('p', { className: 'ask-text' }, t('Scripts, the Python console and add-ons you installed run on CPython 3.14 (Pyodide), with its standard library and packages with C extensions such as numpy; the interpreter built into the program is there when CPython is not.', '스크립트, Python 콘솔, 설치한 애드온은 CPython 3.14(Pyodide)에서 실행되며 표준 라이브러리와 numpy 같은 C 확장 패키지를 쓸 수 있습니다. CPython이 없을 때는 프로그램에 내장된 인터프리터가 실행합니다.')),
      row(t('Run Python with', 'Python 실행'), select({
        value: mode(), testid: 'py-runtime',
        options: [['auto', t('Automatic: CPython, installed on first use', '자동: CPython, 처음 쓸 때 설치')], ['cpython', t('CPython only', 'CPython만')], ['builtin', t('Built-in interpreter only', '내장 인터프리터만')]],
        onChange: (v) => { settings.pythonRuntime = v; app.saveSettings(); apply(); show(); },
      })),
      h('div', { className: 'pkg-row' }, h('div', { className: 'pkg-head' }, h('strong', {}, 'CPython (Pyodide)'), state), bar, line, h('div', { className: 'pkg-buttons' }, go)),
      h('h4', { className: 'py-head' }, t('Packages (pip)', '패키지 (pip)')),
      h('div', { className: 'py-pip' }, name, button(t('Install', '설치'), add, { testid: 'py-pip-install' })), pipLine, list,
    );
    const refresh = () => { if (root.isConnected) show(); else listeners.delete(refresh); };
    listeners.add(refresh);
    show();
    return root;
  }

  return { page, start };
}
