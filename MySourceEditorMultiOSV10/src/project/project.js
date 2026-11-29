// Projects (Source Insight): a name, one or more root folders, file filters; opening a project reads every source
// file below the roots into the symbol database of the Rust core (desktop: the backend walks and parses on
// several threads; browser: a folder picked with the File System Access API is read here and handed to the core
// worker). Projects are remembered; the open one is synchronised as files are saved, added or renamed.
import { call as core } from '../core/core.js';
import * as native from '../platform/native.js';
import { PROJECTS_KEY, loadList, saveList } from '../domain/settings.js';
import { t } from '../i18n.js';

const id = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const baseName = (path) => String(path ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(path ?? '');

/** The browser: a project is a folder handle kept in IndexedDB; its files are read through it. */
async function walkHandle(dir, prefix, filter, out, limit, onFile) {
  for await (const entry of dir.values()) {
    if (out.length >= limit) return;
    const path = `${prefix}/${entry.name}`;
    if (entry.kind === 'directory') {
      if (filter.folder(entry.name)) await walkHandle(entry, path, filter, out, limit, onFile);
    } else if (filter.file(entry.name)) {
      out.push({ path, handle: entry });
      onFile?.(out.length);
    }
  }
}

function globList(text) {
  return String(text ?? '').split(/[;|\n,]/).map((g) => g.trim()).filter(Boolean).map((g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'));
}
export function makeFilter(include, exclude) {
  const inc = globList(include);
  const exc = globList(exclude);
  return { file: (name) => (!inc.length || inc.some((r) => r.test(name))) && !exc.some((r) => r.test(name)), folder: (name) => !exc.some((r) => r.test(name)) };
}

/**
 * app: { settings(), notify(kind, text), showError(key, e), withProgress(titleKey, name, task, o), changed() — the project or its index changed }
 */
export function createProjects(app) {
  const st = { current: null, stats: null, files: [], handles: new Map(), indexing: false, symbolNames: null };

  const all = () => loadList(PROJECTS_KEY);
  const store = (list) => saveList(PROJECTS_KEY, list);

  function save(project) {
    const list = all().filter((p) => p.id !== project.id);
    list.unshift({ ...project, at: Date.now() });
    store(list.slice(0, 40));
  }

  function remove(projectId) {
    store(all().filter((p) => p.id !== projectId));
    native.forgetWebHandle(`project:${projectId}`);
    if (st.current?.id === projectId) close();
  }

  /** A new project over folders (desktop: paths; web: one picked folder). */
  async function create({ name, roots = [], include, exclude, handle = null, files = null, source = null } = {}) {
    const s = app.settings();
    const project = { id: id(), name: name || baseName(roots[0] ?? handle?.name ?? 'project'), roots, include: include ?? s.projectInclude, exclude: exclude ?? s.projectExclude, web: !native.isDesktop(), at: Date.now(), ...(files?.length ? { files } : {}), ...(source ? { source } : {}) };
    if (handle) { await native.storeWebHandle(`project:${project.id}`, handle); st.handles.set(project.id, handle); project.roots = [handle.name]; }
    save(project);
    await open(project.id);
    return project;
  }

  function update(project) {
    save(project);
    if (st.current?.id === project.id) st.current = project;
    app.changed();
  }

  async function open(projectId) {
    const project = all().find((p) => p.id === projectId);
    if (!project) throw new Error(t('project.missing'));
    st.current = project;
    save(project);
    app.changed();
    await rebuild();
    return project;
  }

  function close() {
    st.current = null;
    st.stats = null;
    st.files = [];
    st.symbolNames = null;
    core('indexClear').catch(() => {});
    app.changed();
  }

  /** Reads every file of the project into the index again. */
  async function rebuild() {
    const project = st.current;
    if (!project) return null;
    const s = app.settings();
    st.indexing = true;
    app.changed();
    try {
      let result;
      if (native.isDesktop()) {
        result = await app.withProgress('progress.index', project.name, (op) => native.invoke('src_project_scan', { roots: project.files?.length ? project.files : project.roots, include: project.include ?? '', exclude: project.exclude ?? '', maxSize: s.projectMaxFileMb * 1048576, fallback: s.fallbackEncoding, clear: true, op }), { delay: 300, cancellable: true });
      } else {
        result = await indexWeb(project);
      }
      st.stats = await core('indexStats');
      st.files = await core('projectFiles');
      st.symbolNames = null;
      app.notify('success', t('project.indexed', { name: project.name, files: result.files.toLocaleString(), symbols: result.symbols.toLocaleString() }));
      return result;
    } catch (error) {
      if (!/cancel/i.test(String(error?.message ?? error))) app.showError('error.project', error, project.name);
      return null;
    } finally {
      st.indexing = false;
      app.changed();
    }
  }

  async function webHandle(project) {
    let handle = st.handles.get(project.id) ?? await native.loadWebHandle(`project:${project.id}`);
    if (!handle) throw new Error(t('project.noHandle'));
    if (handle.queryPermission && (await handle.queryPermission({ mode: 'read' })) !== 'granted') {
      if ((await handle.requestPermission?.({ mode: 'read' })) !== 'granted') throw new Error(t('project.noPermission'));
    }
    st.handles.set(project.id, handle);
    return handle;
  }

  async function indexWeb(project) {
    const handle = await webHandle(project);
    const filter = makeFilter(project.include, project.exclude);
    const maxSize = app.settings().projectMaxFileMb * 1048576;
    return app.withProgress('progress.index', project.name, async (op, report) => {
      const files = [];
      await walkHandle(handle, handle.name, filter, files, 50000, (n) => { if (n % 50 === 0) report({ fraction: 0.05, text: t('project.found', { n }) }); });
      // a Source Insight project lists its files: only those (by their path below the root)
      if (project.files?.length) {
        const want = new Set(project.files.map((f) => String(f).replace(/\\/g, '/').toLowerCase()));
        const listed = files.filter((f) => want.has(f.path.split('/').slice(1).join('/').toLowerCase()));
        if (listed.length) files.splice(0, files.length, ...listed);
      }
      await core('indexClear');
      let symbols = 0;
      let done = 0;
      const batch = [];
      const flush = async () => { if (!batch.length) return; const r = await core('indexFiles', { files: batch.splice(0) }, op); symbols += r.symbols; };
      for (const f of files) {
        const file = await f.handle.getFile();
        done += 1;
        if (file.size > maxSize) continue;
        const text = await file.text();
        if (text.slice(0, 8000).includes('\u0000')) continue;
        batch.push({ path: f.path, text, stamp: file.lastModified });
        if (batch.length >= 40) await flush();
        if (done % 20 === 0) report({ fraction: done / files.length, text: `${done} / ${files.length}` });
      }
      await flush();
      st.webFiles = new Map(files.map((f) => [f.path, f.handle]));
      return { files: files.length, symbols };
    }, { delay: 200 });
  }

  /** The browser: a project file's handle (to open it as a document). */
  const webFile = (path) => st.webFiles?.get(path) ?? null;

  /** A saved or opened document goes into the index (so its symbols are current). */
  async function indexText(path, text, lang = null) {
    if (!path || !app.settings().autoIndex) return;
    await core('indexFile', { path, text, lang, stamp: Date.now() }).catch(() => {});
    st.symbolNames = null;
  }

  /** name → kind of every symbol (cached until the index changes). */
  async function symbolNames() {
    if (!st.symbolNames) {
      const obj = await core('symbolNames').catch(() => ({}));
      st.symbolNames = new Map(Object.entries(obj));
    }
    return st.symbolNames;
  }

  const inProject = (path) => Boolean(path) && st.files.some((f) => f.path.toLowerCase() === String(path).replace(/\\/g, '/').toLowerCase());

  return {
    all, create, open, close, rebuild, update, remove, save, indexText, symbolNames, inProject, webFile, webHandle,
    get current() { return st.current; },
    get stats() { return st.stats; },
    get files() { return st.files; },
    get indexing() { return st.indexing; },
    refreshFiles: async () => { st.files = await core('projectFiles').catch(() => []); st.stats = await core('indexStats').catch(() => null); st.symbolNames = null; app.changed(); },
  };
}
