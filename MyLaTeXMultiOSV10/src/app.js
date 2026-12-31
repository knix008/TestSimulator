// The main window: the open projects and files, their tabs, the bars, and what the commands (commands.js) need to
// do their work. Panels, the preview, the start page and the tools have files of their own.
import { Assistant } from './ai/assistant.js';
import { serveWindows } from './windowhost.js';
import { call, bytesOf, start, onFault } from './engine.js';
import { ask as desk, tex as deskBytes, listen } from './platform/backend.js';
import { Project, isText, isSource, textOf } from './project.js';
import { TexEditor, mathAt } from './texeditor.js';
import { PdfView } from './pdfview.js';
import { PictureView } from './pictureview.js';
import { Live } from './live.js';
import { isTex } from './texlang.js';
import { T, said, setLanguage, getLanguage, formatBytes } from './i18n.js';
import { loadSettings, storeSettings, normalizeSettings, loadRecent, storeRecent, LEFT_LEAST, PANEL_LEAST } from './domain/settings.js';
import { applyFont, applyTheme, themeNow, watchSystemLook, nextThemeId } from './themes.js';
import { applyUiZoom, uiZoom } from './uizoom.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { fileIcon, stem, folderOf, joined, tidyPath, FORMATS } from './files.js';
import { escapeHtml, clamp, keyLabel } from './ui/dom.js';
import { showMenu, closeMenu, menuKey, menusInWindow } from './ui/menu.js';
import { dialogOpen, confirmDialog, formDialog, alertDialog, GRIP } from './ui/dialog.js';
import { closeThemePicker, showThemePicker } from './ui/themepicker.js';
import { play } from './ui/transition.js';
import { setSelectValue } from './ui/selects.js';
import * as native from './platform/native.js';
import { makeCommands, makeMenus, usable, keyOf, headName } from './commands.js';
import { contextMenu } from './contextmenu.js';
import { makePanels } from './panels.js';
import { makePreview } from './preview.js';
import { makeStart } from './startpage.js';
import { makeAccount } from './account.js';
import { openWindow } from './windows.js';
import { mountProgress, begin, end, during, far, counted, breathe } from './progress.js';
import { itemsAt } from './item.js';
import { HEADS, THEOREMS, TEXT, MATH } from './inserts.js';
import { packageInto, packagesOf, lineInto, fontsOf, fontInto, FONT_ROLES, hasHangul, mostlyHangul, setsKorean, rootOf } from './preamble.js';
import { change as changeCells } from './cells.js';
import { fileWanted, noteText, problemText } from './notes.js';
import * as drafts from './drafts.js';

const VERSION = globalThis.__MYLATEX_BUILD__?.version ?? '1.0.0';
const root = document.querySelector('#app');
const store = globalThis.localStorage;
const esc = escapeHtml;
let count = 0;
const slashes = (p) => String(p).replace(/\\/g, '/');

/** The formula around a place; just before and just behind it is outside. */
const insideMath = (v, pos) => { const m = mathAt(v.cm.state.doc, pos); return m && pos > m.from && pos < m.to ? m : null; };
const recallKind = () => { try { return localStorage.getItem('mylatex.formulaKind') || 'inline'; } catch { return 'inline'; } };
const app = {
  version: VERSION,
  settings: loadSettings(store),
  recent: loadRecent(store),
  projects: new Map(), docs: [], doc: null, onStart: true, focused: false, maximized: false,
  log: [], samples: null, server: null, live: null, engines: [], webProjects: [],
  root,
  /** The text editor of the shown file, or null. */
  get view() { return this.doc?.kind === 'tex' ? this.doc.view : null; },
  /** The project of the shown file, or null (a single PDF file has none). */
  get project() { return this.doc?.project ?? null; },
  /** What the shown text is: tex, bib, md or text. */
  get mode() { const d = this.doc; if (d?.kind !== 'tex') return d?.kind ?? ''; return isTex(d.path) ? 'tex' : d.format === 'bib' ? 'bib' : ['md', 'markdown'].includes(d.format) ? 'md' : 'text'; },
  /** The pages that zoom: of an opened PDF file, or of the preview when it was worked in last. */
  get pager() { const d = this.doc; if (!d || this.onStart) return null; if (d.kind !== 'tex') return d.view; return this.preview?.active ? this.preview.view : null; },
  /** The PDF there is now: { id, pages, bytes, name } */
  pdfNow() { const d = this.doc; if (!d) return null; if (d.kind === 'pdf') return { id: d.engine, pages: d.view.sizes.length, bytes: d.bytes, name: d.name, page: d.view.current ?? 0 }; const p = this.project?.pdf; return p ? { id: p.id, pages: p.pages.length, bytes: p.bytes, name: `${stem(p.main)}.pdf`, page: this.preview.page() } : null; },

  // ───────────────────────── commands
  act(id, anchor = null) {
    const cmd = this.commands[id];
    if (!cmd || !usable(this, cmd)) return false;
    closeMenu();
    this.anchor = anchor;
    try { const r = cmd.run(); r?.catch?.((error) => this.failed(error)); } catch (error) { this.failed(error); }
    this.barState();
    return true;
  },
  failed(error) {
    if (error?.cancelled || /^stopped/.test(error?.message ?? '')) { this.notice(T('멈췄습니다', 'Stopped')); return; }
    if (String(error?.message) === 'sign in first') { this.account.signIn(); return; }
    this.note('error', String(error?.message ?? error)); this.notice(said(error), 'error'); if (globalThis.__app?.trace) console.error(error);
  },
  /** A line in the status bar for a while. */
  notice(text, kind = 'info') {
    this.message = { text, kind };
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => { this.message = null; renderStatus(); }, kind === 'error' ? 9000 : 5000);
    renderStatus();
  },
  note(what, detail) { this.log.push({ time: Date.now(), what, detail }); if (this.log.length > 500) this.log.splice(0, 100); },

  // ───────────────────────── settings
  set(patch) {
    const was = this.settings;
    this.settings = normalizeSettings({ ...was, ...patch });
    storeSettings(store, this.settings);
    const s = this.settings;
    const differs = (...keys) => keys.some((k) => JSON.stringify(was[k]) !== JSON.stringify(s[k]));
    if (differs('language')) { this.message = null; setLanguage(s.language); native.setBackendLanguage(s.language); this.commands = makeCommands(this); this.menus = makeMenus(this); keyMap = null; }
    if (differs('theme', 'customTheme', 'followContrast')) applyTheme(themeNow(s));
    if (differs('fontFamily', 'fontSize', 'fontWeight', 'fontStyle')) applyFont(s);
    if (differs('uiZoom')) (window.top.__mylatexFrame ? window.top.__mylatexFrame(s.uiZoom / 100) : applyUiZoom(s.uiZoom, true));
    if (differs('editorFont', 'editorSize', 'editorLine', 'indentSize', 'lineNumbers', 'activeLine', 'wrap', 'spellcheck')) for (const d of this.docs) if (d.kind === 'tex') d.view.restyle();
    if (differs('autosaveMinutes')) keepDrafts();
    if (differs('openIn')) native.setOpenIn(s.openIn === 'window');
    if (differs('mcpOn')) this.outside?.apply();
    if (differs('enginePlaces')) this.learnEngines();
    if (differs('language', 'theme', 'customTheme', 'fontFamily', 'fontSize', 'uiZoom')) renderShell(); else this.render();
    if (this.onStart) this.start.refresh(patch);
    if (differs('previewOn', 'previewPlace', 'theme', 'customTheme', 'language')) this.preview.apply();
  },
  panel(side, tab) {
    const keys = { left: ['leftOpen', 'leftTab'], right: ['rightOpen', 'rightTab'], bottom: ['bottomOpen', 'bottomTab'] }[side];
    this.set({ [keys[0]]: true, [keys[1]]: tab });
  },
  confirm: (params) => confirmDialog(params),
  /** A few questions in a small window → the values, or null. */
  form: (title, glyph, fields, more = {}) => formDialog({ title, icon: glyph, fields, labelWidth: 170, width: 480, ...more }),

  // ───────────────────────── projects
  /** The project of a folder (or of an id on the server), read once. */
  async enter(rootPath, name = null, role = 'owner') {
    const key = native.desktop ? rootPath.replace(/[\\/]+$/, '') : rootPath;
    const same = this.projects.get(key.toLowerCase()); if (same) return same;
    const p = new Project(key, name ?? native.baseName(key), {
      files: () => this.panels.filesChanged(),
      building: (x) => { if (x === this.carded && x.step) { const m = / (\d+) (\d+)$/.exec(x.step); far(m && Number(m[2]) ? Math.min(1, m[1] / m[2]) : null, stepText(x.step)); } if (x === this.project) { renderStatus(); this.barState(); this.preview.working(); } },
      built: (x, report) => this.built(x, report),
      shown: (x) => { if (x === this.project) this.preview.show(x); },
    }, role);
    this.projects.set(key.toLowerCase(), p);
    try { await p.load(undefined, (n, all) => counted(n, all, T('파일 읽기', 'Reading files'))); } catch (error) { this.projects.delete(key.toLowerCase()); throw error; }
    if (this.live) this.live.enter(p.root);
    return p;
  },
  /** A project without open files is let go. */
  leave(p) {
    if (!p || this.docs.some((d) => d.project === p)) return;
    for (const [k, x] of this.projects) if (x === p) this.projects.delete(k);
    this.live?.leave(p.root); p.close();
  },
  /** Reads what is new on the disk, or was changed by others. */
  async freshen(p = this.project) {
    if (!p || p.freshening) return;
    p.freshening = true;
    try {
      await p.load((path) => this.docs.some((d) => d.project === p && d.path === path && d.kind === 'tex'));
      if (!native.desktop) return;
      for (const d of this.docs) {
        if (d.project !== p || d.kind !== 'tex') continue;
        const f = p.files.find((x) => x.path === d.path); if (!f || f.time === d.time) continue;
        const { bytes, time } = await p.read(d.path); const text = textOf(bytes).replace(/\r\n?/g, '\n');
        d.time = time; if (text === d.view.saved) continue;
        if (!this.dirty(d)) { d.view.replace(text); d.view.markSaved(text); this.notice(T(`다른 프로그램이 바꾼 내용을 읽었습니다: ${d.name}`, `Changed by another program and read again: ${d.name}`)); } else { d.outside = text; messageBar(); }
      }
    } catch (error) { this.failed(error); } finally { p.freshening = false; }
  },
  sampleGroups() {
    const { groups = [], samples = [] } = this.samples ?? {};
    return groups.map((g) => ({ id: g.id, icon: g.icon, name: T(g.ko, g.en), samples: samples.filter((x) => x.group === g.id).map((x) => ({ ...x, name: T(x.ko, x.en), about: T(x.about_ko ?? '', x.about_en ?? '') })) })).filter((g) => g.samples.length);
  },
  /** Asks for a name (and a folder), and begins with a template. */
  async newProject(sample = '', given = null) {
    const list = (this.samples?.samples ?? []); const chosen = list.find((x) => x.id === sample) ?? list[0];
    const r = given ?? await openWindow('newproject', { samples: this.samples, sample: chosen?.id ?? '', folder: native.desktop ? await this.projectsFolder() : '', author: this.settings.author });
    if (!r) return null;
    if (r.author !== undefined && r.author !== this.settings.author) this.set({ author: r.author });
    const files = await this.sampleFiles(r.sample, r.language ?? getLanguage(), r);
    return this.create(r.name, files, r.folder);
  },
  async projectsFolder() { this.home_ ??= await native.invokeCommand('projects_folder').catch(() => ''); return this.home_; },
  /** The files of a template, with the title and the author put in. */
  async sampleFiles(id, language, { title = '', author = '' } = {}) {
    const s = this.samples?.samples.find((x) => x.id === id);
    if (!s) return [['main.tex', `\\documentclass[11pt,a4paper]{article}\n${language === 'ko' ? '\\usepackage[hangul]{kotex}\n' : ''}\n\\begin{document}\n\n\\end{document}\n`]];
    return Promise.all(s.files.map(async (f) => {
      const r = await fetch(new URL(`samples/${id}/${s.shared?.includes(f) ? 'all' : language}/${f}`, document.baseURI)); if (!r.ok) throw new Error(`no such file: ${f}`);
      const bytes = new Uint8Array(await r.arrayBuffer()); if (f !== s.main) return [f, bytes];
      let text = new TextDecoder().decode(bytes); const safe = (w) => call('safe', { text: w });
      if (title) text = written(text, 'title', () => safe(title));
      // Notes and numbers of affiliations stay with the author.
      if (author) text = written(text, 'author', (was) => { const m = /^[^\\$,]*?(?=\s*(?:\\(?:thanks|IEEE|inst|corref)|\$|,| and ))/.exec(was.replace(/~/g, ' ')); return m?.[0].trim() ? `${safe(author)}${was.slice(m[0].length)}` : safe(author); });
      return [f, text];
    }));
  },
  /** Makes a project out of files [[path, bytes or text]] and shows its main file. */
  async create(name, files, folder = '') {
    begin(T('문서를 만드는 중', 'Making the document'), name);
    try {
      let at;
      if (native.desktop) {
        const base = `${(folder || await this.projectsFolder()).replace(/[\\/]+$/, '')}`; const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim() || 'document';
        at = `${base}/${clean}`; for (let n = 2; (await native.pathsExist([at]))[0]; n += 1) at = `${base}/${clean} ${n}`;
      } else at = (await desk('project_new', { name })).root;
      for (const [i, [path, data]] of files.entries()) { counted(i, files.length, native.baseName(path)); await desk('write', { root: at, path }, typeof data === 'string' ? new TextEncoder().encode(data) : data); }
      far(null, T('문서를 여는 중', 'Opening the document'));
      const p = await this.enter(at, native.desktop ? null : name);
      const main = p.main() || files.find((f) => isText(f[0]))?.[0];
      const d = main ? await this.openIn(p, main) : null;
      if (!native.desktop) this.learnProjects();
      if (d && this.settings.buildOn !== 'off') this.build({ quiet: true }).catch((error) => this.failed(error));
      return d;
    } finally { end(); }
  },
  /** The document to practise on (tutorial): the same one again, with a fresh text. */
  async practice(name, text) {
    const root_ = native.desktop ? `${await this.projectsFolder()}/${name}` : this.webProjects.find((p) => p.name === name && p.role === 'owner')?.root;
    if (!root_ || native.desktop && !(await native.pathsExist([root_]))[0]) return this.create(name, [['main.tex', text]]);
    const p = await this.enter(root_, native.desktop ? null : name); const d = p.has('main.tex') ? await this.openIn(p, 'main.tex') : null; if (!d) { await p.write('main.tex', text); return this.openIn(p, 'main.tex'); }
    for (let i = 0; i < 40 && d.view.shared?.fresh; i += 1) await new Promise((done) => { setTimeout(done, 100); });
    d.view.replace(text); this.learn(d); return d;
  },
  /** A new file beside the others. */
  async newFile(dir = '') {
    const p = this.project; const r = await this.form(T('새 파일', 'New file'), 'fileNew', [{ id: 'kind', label: T('종류', 'Kind'), icon: 'template', type: 'select', value: 'tex', options: [['tex', T('LaTeX 글 (.tex)', 'LaTeX text (.tex)')], ['bib', T('문헌 목록 (.bib)', 'Sources (.bib)')], ['sty', T('내 패키지 (.sty)', 'Package of your own (.sty)')], ['tikz', T('그림 원문 (.tikz)', 'Drawing (.tikz)')], ['txt', T('텍스트 (.txt)', 'Plain text (.txt)')], ['folder', T('폴더', 'Folder')]] }, { id: 'name', label: T('이름', 'Name'), icon: 'edit', type: 'text', value: dir ? `${dir}/` : '', autofocus: true }, { id: 'take', label: T('주 파일에 \\input 으로 넣기', 'Take it in with \\input'), icon: 'textFromFile', type: 'checkbox', value: false }]);
    if (!r?.name.trim()) return;
    let path = tidyPath(slashes(r.name.trim())); if (r.kind === 'folder') { await p.ask('mkdir', { path }); await this.freshen(p); return; }
    if (!/\.[A-Za-z0-9]+$/.test(path)) path += `.${r.kind}`;
    if (p.has(path)) { this.notice(T('같은 이름의 파일이 있습니다', 'There is a file of this name'), 'warning'); return; }
    await p.write(path, r.kind === 'sty' ? `\\ProvidesPackage{${stem(path)}}\n\n` : '');
    if (r.take && r.kind === 'tex') { const main = p.main(this.doc?.path ?? ''); const at = this.fromMain(p, path).replace(/\.tex$/, ''); await this.editFile(p, main, (t) => { const e = t.lastIndexOf('\\end{document}'); return e < 0 ? null : { from: e, to: e, insert: `\\input{${at}}\n\n` }; }); }
    await this.openIn(p, path);
  },
  /** A path as the main file names it. */
  fromMain(p, path) { const dir = folderOf(p.main(this.doc?.path ?? '')); if (!dir) return path; if (path.startsWith(`${dir}/`)) return path.slice(dir.length + 1); return `${dir.split('/').map(() => '..').join('/')}/${path}`; },

  // ───────────────────────── files
  add(doc) {
    count += 1;
    doc.id = count;
    doc.el = document.createElement('div');
    doc.el.className = `doc doc-${doc.kind}`;
    root.querySelector('#doc-host').append(doc.el);
    this.docs.push(doc);
    return doc;
  },
  addText(p, path, text, more = {}) {
    const doc = this.add({ kind: 'tex', project: p, path, name: native.baseName(path), format: native.extOf(path), file: native.desktop ? `${slashes(p.root)}/${path}` : null, ...more });
    const web = !native.desktop && this.live;
    doc.view = new TexEditor(doc.el, { text, path, readOnly: p.readOnly || doc.format === 'log', shared: web ? { fresh: true, version: 0, epoch: '' } : null }, {
      changed: (what) => this.changed(doc, what), keydown: (event) => keydown(event), menu: (event) => contextMenu(this, event), settings: () => this.settings,
      complete: (before) => { p.at = doc.path; if (!isTex(doc.path)) return null; return p.say('project_complete', { main: p.main(doc.path), path: doc.path, before }); },
      hover: (text_, pos) => this.hover(doc, text_, pos), needs: (name) => { if (name && this.settings.snippetsPackages) this.need(name); },
      push: (m) => this.live.say({ t: 'push', p: p.root, path: doc.path, ...m }), cursor: (at, head) => this.live.say({ t: 'cursor', p: p.root, path: doc.path, at, head }),
      conflict: (mine) => this.conflict(doc, mine),
    });
    if (web) this.live.open(p.root, path, { state: () => doc.view.state(), heard: (m) => { doc.view.heard(m); if (m.t === 'doc') this.learn(doc); } });
    return doc;
  },
  addPdf(bytes, name, more = {}) {
    const { pdf, pages } = call('open_pdf', {}, bytes);
    const doc = this.add({ kind: 'pdf', engine: pdf, name, format: native.extOf(name) || 'pdf', bytes, ...more });
    doc.view = new PdfView(doc.el, pdf, pages, this.pageHooks());
    return doc;
  },
  pageHooks() { return { zoom: () => this.zoomed(), scroll: () => { this.panels.scrolled(); renderStatus(); }, menu: (event) => contextMenu(this, event), selected: () => this.barState(), openLink: (url) => this.openLink(url), keydown: (event) => keydown(event), failed: (error) => this.failed(error), copyArea: () => this.copyArea(), chosen: () => this.notice(T('Ctrl+C 를 누르면 그림으로 복사합니다. 테두리를 끌면 크기가 바뀝니다', 'Ctrl+C copies it as a picture. Drag its edges to change it')) }; },
  /** Shows a file of a project. */
  async openIn(p, path, at = null) {
    const same = this.docs.find((d) => d.project === p && d.path === path);
    let doc = same;
    if (!doc) {
      if (isText(path)) {
        if (!native.desktop && this.live) doc = this.addText(p, path, p.text(path));
        else {
          const { bytes, time } = await p.read(path); const raw = textOf(bytes);
          doc = this.docs.find((d) => d.project === p && d.path === path) ?? this.addText(p, path, raw.replace(/\r\n?/g, '\n'), { time, crlf: /\r\n/.test(raw) });
          p.set(path, doc.view.text(), time);
        }
      } else doc = await this.openOther(p, path);
    }
    if (!doc) return null;
    this.show(doc);
    if (at && doc.kind === 'tex') doc.view.go(at);
    return doc;
  },
  async openOther(p, path) {
    const e = native.extOf(path); const name = native.baseName(path); const more = { project: p, path, file: native.desktop ? `${slashes(p.root)}/${path}` : null };
    if (e === 'pdf') return this.addPdf((await p.read(path)).bytes, name, more);
    if (e === 'eps' || e === 'ps') return this.addPdf(await this.fromPs({ root: p.root, path }), name, more);
    if (native.pictureMime(name).startsWith('image/')) { const { bytes } = await p.read(path); const doc = this.add({ kind: 'image', name, format: e, bytes, ...more }); doc.view = new PictureView(doc.el, bytes, native.pictureMime(name), { zoom: () => this.zoomed(), menu: (event) => contextMenu(this, event), keydown: (event) => keydown(event) }); return doc; }
    this.notice(T(`이 종류의 파일은 열 수 없습니다: ${name}`, `This kind of file is not shown: ${name}`), 'warning'); return null;
  },
  /** PostScript as PDF, to be shown. */
  async fromPs(v, bytes = null) { const { value, data } = await deskBytes('ps_pdf', v, bytes); if (value?.trouble) this.notice(`${T('PostScript 파일에 잘못된 곳이 있습니다', 'Something in the PostScript file is wrong')}: ${value.trouble}`, 'warning'); return data; },
  async open() {
    const files = await native.chooseFiles([{ name: T('LaTeX와 문서', 'LaTeX and documents'), extensions: native.OPEN_EXTENSIONS }, { name: 'LaTeX', extensions: ['tex', 'ltx', 'bib', 'sty', 'cls'] }, { name: 'PDF, PostScript', extensions: ['pdf', 'ps', 'eps'] }, { name: T('모든 파일', 'All files'), extensions: ['*'] }]);
    await this.openFiles(files);
  },
  async openFolder(path = null) { const f = path ?? await native.chooseFolder(); if (!f) return; const p = await during(T('프로젝트를 여는 중', 'Opening the project'), f, () => this.enter(f)); const main = p.main(); if (main) await this.openIn(p, main); else { this.leave(p); this.notice(T('이 폴더에는 .tex 파일이 없습니다', 'There is no .tex file in this folder'), 'warning'); } },
  openPath(path) { return this.openFile({ path }).catch((error) => { this.failed(error); if (/no such|cannot find|os error/i.test(String(error?.message))) this.forget(path); }); },
  openRecent(r) { return (r.root ? this.openWeb(r.root, r.name, r.role) : this.openPath(r.path)); },
  /** A project on the server. */
  async openWeb(id, name = '', role = 'owner') { try { const p = await during(T('프로젝트를 여는 중', 'Opening the project'), name, () => this.enter(id, name, role)); const main = p.main() || p.files.find((f) => !f.dir && isText(f.path))?.path; if (main) await this.openIn(p, main); else { await p.write('main.tex', (await this.sampleFiles('', getLanguage()))[0][1]); await this.openIn(p, 'main.tex'); } if (!p.pdf) p.fetch().catch(() => {}); } catch (error) { this.failed(error); } },
  async openFiles(files) {
    if (native.desktop) { for (const f of files) await this.openPath(f.path); return; }
    const list = []; await during(T('파일을 읽는 중', 'Reading the files'), files[0]?.file?.name ?? files[0]?.name ?? '', async () => { for (const [i, f] of files.entries()) { counted(i, files.length); list.push(await native.openBytes(f)); } });
    const zip = list.filter((x) => native.extOf(x.name) === 'zip'); const pages = list.filter((x) => ['pdf', 'ps', 'eps'].includes(native.extOf(x.name))); const texts = list.filter((x) => isText(x.name));
    for (const z of zip) { const { root: id, name } = await during(T('프로젝트를 여는 중', 'Opening the project'), z.name, () => desk('project_new', { name: stem(z.name) }, z.bytes)); await this.openWeb(id, name); this.learnProjects(); }
    if (texts.length) { const main = texts.find((x) => /\\documentclass/.test(textOf(x.bytes))) ?? texts[0]; await this.create(stem(main.name), list.filter((x) => !zip.includes(x)).map((x) => [x.name, x.bytes])); return; }
    for (const x of pages) await during(T('문서를 여는 중', 'Opening'), x.name, async () => { this.show(this.addPdf(native.extOf(x.name) === 'pdf' ? x.bytes : await this.fromPs({}, x.bytes), x.name)); });
  },
  /** Opens a file of the computer (desktop): in the project it belongs to, or alone. */
  async openFile(file) {
    if (!native.desktop) { await this.openFiles([file]); return this.doc; }
    const path = slashes(file.path); const same = this.docs.find((d) => d.file && slashes(d.file).toLowerCase() === path.toLowerCase());
    if (same) { this.show(same); return same; }
    const e = native.extOf(path); const name = native.baseName(path);
    return during(T('문서를 여는 중', 'Opening'), name, async () => {
      if (e === 'zip') { const { bytes } = await native.openBytes({ path }); const base = await this.projectsFolder(); let at = `${base}/${stem(name)}`; for (let n = 2; (await native.pathsExist([at]))[0]; n += 1) at = `${base}/${stem(name)} ${n}`; await desk('unzip', { root: at }, bytes); await this.openFolder(at); return this.doc; }
      const inside = [...this.projects.values()].find((p) => path.toLowerCase().startsWith(`${slashes(p.root).toLowerCase()}/`));
      let doc;
      if (inside) { doc = await this.openIn(inside, path.slice(slashes(inside.root).length + 1)); if (!doc) return null; } else if (isText(path)) {
        const { bytes } = await native.openBytes({ path }); const up = rootOf(textOf(bytes)); let dir = native.dirOf(path); let rel = name; let main = '';
        // "% !TEX root = ../main.tex": the project begins where the main file is.
        if (up) { const whole = tidyAbsolute(`${dir}/${up}`); const top = native.dirOf(whole); if ((await native.pathsExist([whole]))[0] && path.toLowerCase().startsWith(`${top.toLowerCase()}/`)) { rel = path.slice(top.length + 1); dir = top; main = native.baseName(whole); } }
        const p = await this.enter(dir); if (main) p.choose({ main }); doc = await this.openIn(p, rel);
      } else { const { bytes } = await native.openBytes({ path }); if (e === 'pdf') doc = this.addPdf(bytes, name, { file: path }); else if (e === 'ps' || e === 'eps') doc = this.addPdf(await this.fromPs({}, bytes), name, { file: path }); else throw new Error(T(`이 종류의 파일은 열 수 없습니다: ${name}`, `This kind of file is not shown: ${name}`)); this.show(doc); }
      this.remember(file.path); this.note('open', name);
      return doc;
    });
  },
  remember(path) { this.recent = [{ path, time: Date.now() }, ...this.recent.filter((r) => slashes(r.path) !== slashes(path))].slice(0, 30); storeRecent(store, this.recent); },
  forget(path) { this.recent = this.recent.filter((r) => slashes(r.path) !== slashes(path)); storeRecent(store, this.recent); if (this.onStart) this.start.render(); },
  clearRecent() { this.recent = []; storeRecent(store, []); if (this.onStart) this.start.render(); },
  /** The projects on the server (web). */
  async learnProjects() { if (native.desktop || !this.server?.user) return; try { this.webProjects = await desk('projects'); } catch { this.webProjects = []; } if (this.onStart) this.start.render(); },
  async learnEngines() { try { this.engines = await desk('engines', { places: this.places() }); } catch { this.engines = []; } },
  places() { return this.settings.enginePlaces.split(/[;\n]/).map((x) => x.trim()).filter(Boolean); },

  // ───────────────────────── what a change brings about
  changed(doc, what) {
    if (what === 'edit') {
      doc.draftDue = true;
      clearTimeout(doc.late); doc.late = setTimeout(() => this.learn(doc), 220);
      if (doc.project) doc.project.edited = Date.now();
      if (this.settings.buildOn === 'type' && doc.project && isSource(doc.path)) { clearTimeout(this.typing); this.typing = setTimeout(() => { if (!dialogOpen()) this.build({ quiet: true }).catch((error) => this.failed(error)); }, 1400); }
    }
    if (doc !== this.doc) return;
    if (what === 'focus') { if (doc.view.cm.hasFocus) this.preview.active = false; return; }
    clearTimeout(this.caretLate); this.caretLate = setTimeout(() => { this.barState(); this.panels.changed(what === 'edit' ? 'edit' : 'caret'); if (what === 'caret' && this.settings.previewFollow) this.syncForward(true); }, what === 'edit' ? 120 : 60);
    renderStatus(); markTab(doc);
  },
  /** The engine hears the text as it is now. */
  learn(doc) {
    clearTimeout(doc.late); if (!doc.view || !this.docs.includes(doc)) return;
    if (doc.project && isText(doc.path)) doc.project.set(doc.path, doc.view.text(), doc.project.texts.get(doc.path)?.time ?? null);
    this.marks(doc.project);
    if (doc.project === this.project) this.panels.changed('edit');
  },
  /** Puts what is wrong into the editors of a project. */
  marks(p) {
    if (!p) return; const list = this.problems(p);
    for (const d of this.docs) if (d.project === p && d.kind === 'tex') { const mine = list.filter((x) => x.file === d.path); const key = JSON.stringify(mine.map((x) => [x.line, x.from, x.text])); if (d.marked !== key) { d.marked = key; d.view.notes(mine); } }
  },
  /** Everything that is wrong in a project: [{ level, file, line, from, to, text, more, wanted, note }] */
  problems(p = this.project) {
    if (!p) return []; const r = p.report; const out = []; const seen = new Set();
    for (const n of r?.notes ?? []) { const w = noteText(n); const x = { level: n.level, file: n.file, line: n.line, text: w.title, more: w.more, wanted: fileWanted(n), hint: n.hint, engine: true }; const key = `${x.level}${x.file}${x.line}${x.text}`; if (!seen.has(key)) { seen.add(key); out.push(x); } }
    // What the program finds itself, unless the engine said the same.
    for (const q of p.info().problems) { const same = { no_label: 'ref', no_source: 'cite' }[q.code]; if (same && out.some((x) => x.hint === same && x.more.includes(q.name))) { const x = out.find((y) => y.hint === same && y.more.includes(q.name)); Object.assign(x, { file: q.file, line: q.line, from: q.from, to: q.to, text: problemText(q) }); continue; } out.push({ ...q, text: problemText(q), more: '' }); }
    const order = { error: 0, warning: 1, info: 2 };
    return out.sort((a, b) => (order[a.level] ?? 2) - (order[b.level] ?? 2));
  },
  hover(doc, text, pos) {
    const line = text.lineAt(pos); const at = pos - line.from; const m = [...line.text.matchAll(/\\(?:ref|eqref|autoref|cref|Cref|pageref|nameref|cite[a-z]*|parencite|textcite)\*?(?:\[[^\]]*\])*\{([^}]*)\}/g)].find((x) => at >= x.index && at <= x.index + x[0].length); if (!m) return null;
    const inner = m.index + m[0].length - 1 - m[1].length; let from = inner; const info = doc.project.info(); let html = '';
    for (const raw of m[1].split(',')) {
      const name = raw.trim(); if (at >= from && at <= from + raw.length || at < inner) {
        const s = info.sources.find((x) => x.key === name); const l = info.labels.find((x) => x.name === name);
        if (s) html += `<div class="cm-about">${icon('bookFile')}<div><b>${esc(s.fields.title ?? s.key)}</b><small>${esc([s.fields.author ?? s.fields.editor, s.fields.year ?? s.fields.date, s.fields.journal ?? s.fields.booktitle ?? s.fields.publisher].filter(Boolean).join(' · '))}</small></div></div>`; else if (l) html += `<div class="cm-about">${icon('tag')}<div><b>${esc(l.more || l.name)}</b><small>${esc(l.kind)} · ${esc(l.file)}:${l.line}</small></div></div>`;
      }
      from += raw.length + 1;
    }
    return html ? { html, from: line.from + m.index, to: line.from + m.index + m[0].length } : null;
  },
  /** Others changed the same text while the connection was gone: what was written here is kept beside it. */
  async conflict(doc, mine) { const path = `${doc.path.replace(/(\.[^.]*)?$/, '')}-${T('내 사본', 'mine')}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${doc.format || 'txt'}`; await doc.project.write(path, mine).catch(() => {}); this.notice(T(`연결이 끊긴 동안 쓴 글을 따로 두었습니다: ${path}`, `What you wrote without a connection is kept in ${path}`), 'warning'); },

  dirty(doc) { return doc.kind === 'tex' && Boolean(doc.view.changedSince()); },
  show(doc) {
    const was = this.onStart;
    this.doc = doc; this.onStart = !doc;
    for (const d of this.docs) d.el.hidden = d !== doc;
    this.preview.active = false;
    if (doc?.project) { doc.project.at = doc.path; if (doc.kind === 'tex' && !doc.project.pdf && !doc.project.asked) { doc.project.asked = true; doc.project.fetch().catch(() => {}); } }
    if (was !== this.onStart && root.querySelector('#main-view').childElementCount) this.turn(was); else this.render();
    if (doc) {
      const v = doc.view;
      if (doc.kind !== 'tex' && !doc.seen) { doc.seen = true; v.mode = this.settings.zoomMode || null; v.zoom = this.settings.zoom; }
      v.arrange?.(); v.update?.(); v.overlay?.();
      if (doc.kind === 'tex') { v.cm.requestMeasure(); this.marks(doc.project); }
      this.render(); this.preview.apply();
      requestAnimationFrame(() => { if (!dialogOpen()) v.focus(); });
    } else this.preview.apply();
  },
  /** From the start page to the editor and back, with the chosen screen change. */
  async turn(toEditor) {
    const s = this.settings;
    const page = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
    root.classList.toggle('on-start', !toEditor);
    page.hidden = false; main.hidden = false;
    if (!toEditor) { this.learnProjects(); this.start.render(); }
    this.render();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || s.transition === 'none' || globalThis.__mylatexStill;
    if (!still) await play(root.querySelector('#workspace'), toEditor ? page : main, toEditor ? main : page, { kind: s.transition, duration: s.transitionMs, back: !toEditor && s.transitionBack, ease: s.transitionEase, depth: s.transitionDepth }).catch(() => {});
    page.hidden = !this.onStart; main.hidden = this.onStart;
    if (this.onStart) this.start.shown(); else this.start.hidden();
    if (this.doc) { this.doc.view.arrange?.(); this.doc.view.update?.(); this.doc.view.cm?.requestMeasure(); this.preview.arrange(); }
  },
  home() { if (!this.onStart) { this.back = this.doc; this.show(null); } else if (this.docs.length) this.show(this.docs.includes(this.back) ? this.back : this.docs[this.docs.length - 1]); },

  // ───────────────────────── saving
  async save(doc = this.doc, { build = true } = {}) {
    if (doc.kind !== 'tex') return this.saveAs(doc);
    if (doc.view.shared) { this.notice(T('이 문서는 쓰는 대로 저장됩니다', 'This document is saved as you write'), 'success'); } else {
      if (doc.outside !== undefined && doc.outside !== null) { const r = await this.confirm({ title: T('디스크에서 바뀐 파일', 'Changed on the disk'), message: T(`"${doc.name}"을(를) 다른 프로그램이 바꿨습니다. 덮어쓸까요?`, `Another program changed "${doc.name}". Write over it?`), icon: 'warning', yes: T('덮어쓰기', 'Write over it'), no: T('취소', 'Cancel') }); if (r !== 'yes') return false; doc.outside = null; }
      const text = doc.view.text();
      begin(T('저장하는 중', 'Saving'), doc.name); try { doc.time = await doc.project.write(doc.path, new TextEncoder().encode(doc.crlf ? text.replace(/\n/g, '\r\n') : text)); } catch (error) { this.failed(error); return false; } finally { end(); }
      doc.view.markSaved(text); drafts.remove(doc); doc.project.set(doc.path, text, doc.time);
      if (doc.file) this.remember(doc.file);
      this.notice(`${T('저장했습니다', 'Saved')}: ${doc.name}`, 'success'); this.note('save', doc.path);
    }
    markTab(doc); this.render();
    if (build && this.settings.buildOn !== 'off' && isSource(doc.path) && doc.project) this.build({ quiet: true }).catch((error) => this.failed(error));
    return true;
  },
  unsaved(p) { return this.docs.filter((d) => d.project === p && !d.view?.shared && this.dirty(d)).map((d) => ({ path: d.path, text: d.crlf ? d.view.text().replace(/\n/g, '\r\n') : d.view.text() })); },
  async saveAll(p = null) {
    const list = this.docs.filter((d) => (!p || d.project === p) && this.dirty(d)); if (!list.length) return true;
    if (list.length === 1) return this.save(list[0], { build: false }); begin(T('저장하는 중', 'Saving'), p?.name ?? '');
    try { for (const [i, d] of list.entries()) { counted(i, list.length, d.name); if (!await this.save(d, { build: false })) return false; } return true; } finally { end(); }
  },
  /** A copy under another name; the document stays what it is. */
  async saveAs(doc = this.doc) {
    const bytes = doc.kind === 'tex' ? new TextEncoder().encode(doc.view.text()) : doc.format === 'pdf' || doc.kind === 'image' ? doc.bytes : (await doc.project?.read(doc.path))?.bytes ?? doc.bytes;
    const path = await native.saveBytes(bytes, doc.name, FORMATS[doc.format]?.() ?? doc.format.toUpperCase(), doc.format);
    if (path) this.notice(`${T('저장했습니다', 'Saved')}: ${native.baseName(path)} (${formatBytes(bytes.length)})`, 'success');
    return Boolean(path);
  },
  /** The PDF as the text is now; typesets first when there is none or the text is newer. */
  async readyPdf() {
    const p = this.project; if (this.doc.kind === 'tex' && p && (!p.pdf || p.pdf.time < (p.edited ?? 0) || p.pdf.main !== p.main(this.doc.path))) { const r = await this.build({ quiet: true, card: 350 }); if (r && !r.pdf) { this.panel('bottom', 'problems'); throw new Error(T('조판에서 오류가 나서 PDF를 만들지 못했습니다', 'No PDF came out: see the problems')); } }
    const now = this.pdfNow(); if (!now) throw new Error(T('먼저 조판해 주세요 (F5)', 'Typeset the document first (F5)')); return now;
  },
  async exportTo(format) {
    const d = this.doc; const keep = async (bytes, name, label, ext) => { const path = await native.saveBytes(bytes, name, label, ext); if (path) this.notice(`${T('저장했습니다', 'Saved')}: ${native.baseName(path)} (${formatBytes(bytes.length)})`, 'success'); return path; };
    if (format === 'txt') { await keep(new TextEncoder().encode(call('to_text', { text: this.wholeText() })), `${this.exportName()}.txt`, FORMATS.txt(), 'txt'); return; }
    if (['docx', 'html', 'md'].includes(format)) { const r = await this.exported(format); await keep(r.data, `${this.exportName()}.${format}`, FORMATS[format](), format); if (r.lost.length) this.notice(`${T('찾지 못한 그림', 'Pictures that were not found')}: ${r.lost.slice(0, 3).join(', ')}${r.lost.length > 3 ? ' …' : ''}`, 'warning'); if (r.undrawn) this.notice(T(`LaTeX로 그린 그림 ${r.undrawn}개는 조판되지 않아 소스로 넣었습니다`, `${r.undrawn} drawings could not be typeset and went in as their source`), 'warning'); return; }
    if (format === 'zip') { const { data } = await during(T('ZIP으로 묶는 중', 'Packing the ZIP'), this.project.name, () => this.project.ask('zip', { unsaved: this.unsaved(this.project) })); await keep(data, `${native.desktop ? native.baseName(this.project.root) : this.project.name}.zip`, FORMATS.zip(), 'zip'); return; }
    const pdf = await this.readyPdf(); const name = stem(pdf.name); const page = { id: 'page', label: T('쪽', 'Page'), icon: 'pagesPanel', type: 'number', value: pdf.page + 1, min: 1, max: pdf.pages };
    if (format === 'pdf') { await keep(pdf.bytes, `${name}.pdf`, 'PDF', 'pdf'); return; }
    if (format === 'ps') {
      const r = await this.form(T('PostScript로 저장', 'Save as PostScript'), 'printBooklet', [{ id: 'pages', label: T('쪽 (비우면 모두)', 'Pages (empty: all)'), icon: 'pagesPanel', type: 'text', value: '', placeholder: '1-3, 5' }]); if (!r) return;
      const { value, data } = await during(T('PostScript로 바꾸는 중', 'Turning into PostScript'), name, async () => (await import('./engine.js')).ask('pdf_ps', { pdf: pdf.id, pages: r.pages, name })); await keep(data, `${name}.ps`, 'PostScript', 'ps');
      if (value.flat) this.notice(T(`투명한 곳이 있는 ${value.flat}쪽은 그림으로 넣었습니다`, `${value.flat} pages with transparency went in as pictures`)); return;
    }
    if (format === 'eps') {
      const r = await this.form(T('EPS 그림으로 저장', 'Save as an EPS picture'), 'areaSave', [page, { id: 'tight', label: T('빈 둘레 잘라 내기', 'Cut the empty edges off'), icon: 'crop', type: 'checkbox', value: true }]); if (!r) return;
      await keep(await during(T('EPS로 바꾸는 중', 'Turning into EPS'), name, () => bytesOf('pdf_eps', { pdf: pdf.id, page: clamp(r.page, 1, pdf.pages) - 1, tight: r.tight, name })), `${name}${pdf.pages > 1 ? `-${r.page}` : ''}.eps`, 'EPS', 'eps'); return;
    }
    const r = await this.form(T('쪽을 그림으로 저장', 'Pages as pictures'), 'exportImage', [{ id: 'pages', label: T('쪽 (비우면 현재 쪽)', 'Pages (empty: this one)'), icon: 'pagesPanel', type: 'text', value: '', placeholder: '1-3, 5' }, { id: 'dpi', label: T('해상도', 'Resolution'), icon: 'quality', type: 'select', value: 200, options: [96, 150, 200, 300, 600].map((n) => [n, `${n} dpi`]) }]); if (!r) return;
    const list = r.pages ? pick(r.pages, pdf.pages) : [pdf.page];
    begin(T('그림으로 바꾸는 중', 'Turning into pictures'), name);
    try { for (const [i, n] of list.entries()) { counted(i, list.length, T(`${n + 1}쪽`, `Page ${n + 1}`)); await breathe(); if (!await native.saveBytes(bytesOf('pdf_page', { pdf: pdf.id, page: n, scale: Number(r.dpi) / 72 }), `${name}-${n + 1}.png`, 'PNG', 'png')) return; } } finally { end(); }
    this.notice(T(`그림 ${list.length}개를 저장했습니다`, `${list.length} pictures saved`), 'success');
  },
  exportName() { const n = stem(native.baseName(this.project?.main(this.doc.path) || this.doc.name)); return n === 'main' && this.project ? stem(native.desktop ? native.baseName(this.project.root) : this.project.name) || n : n; },
  /** The document as a file for another program: "docx", "html" or "md" → { data, lost, undrawn }. */
  async exported(format) {
    const p = this.project; const { ask } = await import('./engine.js'); const main = p.main(this.doc.path) || this.doc.path; const label = FORMATS[format]();
    begin(T(`${label} 파일로 내보내는 중`, `Exporting to ${label}`), this.exportName());
    try {
      const v = { text: this.wholeText(), bibs: p.info().bibs.map((b) => p.text(b)).join('\n'), today: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) };
      const need = ask('export_read', v).value; const parts = []; const pictures = []; const all = need.pictures.length + (need.drawings ? 1 : 0);
      for (const [i, name] of need.pictures.entries()) {
        counted(i, all, name); await breathe();
        try { const path = p.say('project_target', { main, path: main, name }); if (!path) continue; const ext = native.extOf(path); const bytes = ext === 'eps' || ext === 'ps' ? (await deskBytes('ps_pdf', { root: p.root, path })).data : (await p.read(path)).bytes; pictures.push({ name, size: bytes.length }); parts.push(bytes); } catch { /* it is named among the lost ones */ }
      }
      let drawn = new Uint8Array();
      if (need.drawings) { counted(need.pictures.length, all, T('그림을 조판하는 중', 'Typesetting the drawings')); await breathe(); drawn = await deskBytes('typeset', {}, new TextEncoder().encode(need.drawings)).then((r) => r.data, () => drawn); }
      far(null, T('파일을 만드는 중', 'Writing the file')); await breathe(); const whole = new Uint8Array(await new Blob([...parts, drawn]).arrayBuffer());
      const r = ask('export_write', { ...v, format, name: this.exportName(), pictures, drawn: drawn.length }, whole); return { data: r.data, ...r.value };
    } finally { end(); }
  },
  /** The main text with everything it takes in. */
  wholeText() {
    const p = this.project; for (const x of this.docs) if (x.project === p && x.kind === 'tex' && x.view.text() !== p.text(x.path)) this.learn(x); // also what was typed just now
    const main = p.main(this.doc.path) || this.doc.path; const seen = new Set();
    const read = (path) => { if (seen.has(path)) return ''; seen.add(path); return p.text(path).replace(/\\(?:input|include|subfile)\s*\{([^}]*)\}/g, (all, name) => { const t = p.say('project_target', { main, path, name }); return t ? read(t) : all; }); };
    return read(main) || this.view.text();
  },
  async copyArea() {
    try {
      const c = await this.pager.crop();
      if (native.desktop) await native.clipboardWriteImage(c.width, c.height, native.toBase64(new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer)));
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise((done) => { c.toBlob(done, 'image/png'); }) })]);
      this.notice(T(`그림으로 복사했습니다 (${c.width} × ${c.height})`, `Copied as a picture (${c.width} × ${c.height})`), 'success');
    } catch (error) { this.failed(error); }
  },
  async saveArea() {
    const v = this.pager; const c = await v.crop(); const bytes = new Uint8Array(await (await new Promise((done) => { c.toBlob(done, 'image/png'); })).arrayBuffer());
    const path = await native.saveBytes(bytes, `${stem(this.doc.name)}-${v.area.page + 1}.png`, T('그림', 'Picture'), 'png'); if (path) this.notice(`${T('저장했습니다', 'Saved')}: ${native.baseName(path)}`, 'success');
  },

  // ───────────────────────── closing
  async close(doc = this.doc) {
    if (this.dirty(doc)) {
      this.show(doc);
      const r = await this.confirm({ title: T('저장하지 않은 내용', 'Not saved'), message: T(`"${doc.name}"의 바뀐 내용을 저장할까요?`, `Save the changes in "${doc.name}"?`), detail: T('저장하지 않으면 바뀐 내용이 없어집니다.', 'Without saving they are lost.'), icon: 'save', yes: T('저장', 'Save'), no: T('저장 안 함', "Don't save"), extra: { label: T('취소', 'Cancel'), icon: 'close' } });
      if (r === 'yes') { if (!await this.save(doc, { build: false })) return false; } else if (r !== 'no') return false;
      else doc.project.set(doc.path, doc.view.saved, doc.time);
    }
    this.drop(doc);
    return true;
  },
  drop(doc) {
    const i = this.docs.indexOf(doc);
    if (i < 0) return;
    this.docs.splice(i, 1);
    clearTimeout(doc.late); drafts.remove(doc);
    if (doc.kind === 'tex' && doc.view.shared) this.live.close(doc.project.root, doc.path);
    doc.view.destroy(); doc.el.remove();
    if (doc.engine) call('close_pdf', { pdf: doc.engine });
    if (this.doc === doc) this.show(this.docs[Math.min(i, this.docs.length - 1)] ?? null); else this.render();
    this.leave(doc.project);
  },
  async closeAll() { for (const d of [...this.docs]) if (!await this.close(d)) return false; return true; },
  async closeOthers() { const keep = this.doc; for (const d of [...this.docs]) if (d !== keep && !await this.close(d)) return; this.show(keep); },
  async exit() { if (await this.closeAll()) native.quitApp(); },
  reveal() { return native.openExternal(native.dirOf(this.doc.file)); },

  // ───────────────────────── typesetting
  async build({ quiet = false, clean = false, card = quiet ? 0 : 1200 } = {}) {
    const p = this.project; const d = this.doc; if (!p || !d) return null; const s = this.settings;
    // Typesetting writes no file of the project: what is not saved goes along with it.
    p.unsaved = () => this.unsaved(p);
    if (p.busy) return p.build(this.buildOptions(), d.path);
    for (const x of this.docs) if (x.project === p && x.kind === 'tex') this.learn(x);
    const main = p.main(d.path); if (!main) { if (!quiet) this.notice(T('조판할 .tex 파일이 없습니다', 'There is no .tex file to typeset'), 'warning'); return null; }
    if (s.autoKorean && !p.readOnly) await this.korean(p, main);
    if (clean) await p.ask('clean', { main });
    if (this.view?.shared) await new Promise((done) => { setTimeout(done, 150); });
    p.quiet = quiet;
    if (!card) return p.build(this.buildOptions(), d.path);
    // Asked for by hand and not done at once: the card says what is going on, and can stop it.
    begin(T('조판하는 중', 'Typesetting'), main, () => p.stop(), card); this.carded = p; far(null, T('LaTeX 실행', 'Running LaTeX'));
    try { return await p.build(this.buildOptions(), d.path); } finally { this.carded = null; end(); }
  },
  buildOptions() { const s = this.settings; return { engine: s.engine, more: { auto: s.autoPackages, offline: s.offline, shell: s.shell && native.desktop, seconds: s.buildSeconds, places: this.places() } }; },
  /** Hangul needs a package: it is put into the main file, where it can be seen and undone. */
  async korean(p, main) {
    const info = p.info(); if (!info.files.some((f) => isTex(f) && hasHangul(p.text(f))) || setsKorean({ class: info.class, packages: packagesOf(p.text(main)).map((name) => ({ name })) }) || !/\\documentclass/.test(p.text(main))) return;
    // A package or class of the project may do it itself.
    if ([...p.texts].some(([f, x]) => /\.(sty|cls)$/i.test(f) && /kotex|xeCJK|luatexko/.test(x.text))) return;
    if (await this.editFile(p, main, (t) => packageInto(t, 'kotex', mostlyHangul(p.text(main)) ? 'hangul' : ''))) { this.notice(T('한글이 있어 \\usepackage{kotex} 를 넣었습니다', 'The text has Korean: \\usepackage{kotex} was put in')); }
  },
  built(p, r) {
    if (!r) return; const errors = r.notes.filter((n) => n.level === 'error').length;
    this.marks(p);
    if (r.installed?.length) this.notice(T(`필요한 패키지를 설치했습니다: ${r.installed.join(', ')}`, `Packages were installed: ${r.installed.join(', ')}`), 'success');
    else if (r.cancelled) this.notice(T('조판을 멈췄습니다', 'Typesetting was stopped'));
    else if (errors) this.notice(T(`조판에서 문제 ${errors}개를 찾았습니다`, `${errors} ${errors === 1 ? 'error' : 'errors'} while typesetting`), 'error');
    else this.notice(T(`조판했습니다 (${r.seconds.toFixed(1)}초)`, `Typeset (${r.seconds.toFixed(1)} s)`), 'success');
    if (errors && !p.quiet && p === this.project) this.panel('bottom', 'problems');
    if (r.pdf && this.settings.copyPdf && native.desktop && !errors && p.pdf?.bytes) p.ask('write', { path: r.main.replace(/\.[^.]+$/, '.pdf') }, p.pdf.bytes).then(() => p.load((path) => isSource(path))).catch((error) => this.notice(`${T('PDF를 옆에 두지 못했습니다', 'The PDF could not be put beside the text')}: ${said(error)}`, 'warning'));
    if (p === this.project) { this.render(); this.panels.changed('edit'); }
  },
  setMain(path) { const p = this.project; const on = p.own.main === path; p.choose({ main: on ? undefined : path }); this.notice(on ? T('주 파일을 자동으로 고릅니다', 'The main file is found automatically') : T(`이제 ${path} 를 조판합니다`, `${path} is typeset from now on`)); this.panels.render(); },
  previewSwitch() { const s = this.settings; this.set(s.previewOn ? { previewOn: false } : { previewOn: true }); },
  previewWindow() { const s = this.settings; this.set(s.previewOn && s.previewPlace === 'window' ? { previewPlace: 'beside' } : { previewOn: true, previewPlace: 'window' }); },
  /** The line of the caret, in the preview. */
  syncForward(quiet = false) {
    const p = this.project; const v = this.view; if (!v || !p?.pdf?.sync) return; if (!quiet && !this.settings.previewOn) this.set({ previewOn: true });
    const list = p.forward(this.doc.path, v.caret().line); if (list.length) this.preview.point(list); else if (!quiet) this.notice(T('이 줄은 미리보기에 나오지 않습니다', 'This line does not come out on a page'), 'warning');
  },
  /** A place on a page, in the text. */
  async syncBack(page, x, y) {
    const p = this.project; const r = p?.back(page, x, y); if (!r) { this.notice(T('원문에서 이 자리를 찾지 못했습니다', 'The place of this in the text is not known'), 'warning'); return; }
    let path = slashes(r.file).replace(/^\.\//, ''); const at = slashes(p.root).toLowerCase(); if (path.toLowerCase().startsWith(`${at}/`)) path = path.slice(at.length + 1);
    if (!p.has(path)) { const dir = folderOf(p.main(this.doc.path)); const t = tidyPath(joined(dir, path)); path = p.has(t) ? t : p.files.find((f) => !f.dir && (`/${path}`).toLowerCase().endsWith(`/${f.path.toLowerCase()}`))?.path ?? ''; }
    if (!path) { this.notice(T('패키지가 만든 부분입니다', 'This part comes from a package'), 'info'); return; }
    await this.openIn(p, path, { line: r.line });
  },

  // ───────────────────────── writing
  hasSelection() { const d = this.doc; return Boolean(this.pager?.hasSelection?.() || d?.kind === 'tex' && d.view.hasSelection()); },
  async clipboard(kind) { const d = this.doc; if (kind === 'copy' && this.pager?.clipboard) { await this.pager.clipboard('copy'); return; } if (d.kind === 'tex') await d.view.clipboard(kind); else if (d.kind === 'image') await d.view.copy(); },
  /** Puts one of the entries of inserts.js in. */
  insert([, , , , template, more]) {
    const v = this.view; if (!v) return;
    if (more.act === 'picture') { this.insertPicture(); return; } if (more.act === 'table') { this.table(); return; }
    if (more.deed) { v.deed(more.deed); return; } if (more.head) { v.heading(more.head); return; }
    const need = () => { for (const [name, options] of [[more.pkg, more.options ?? ''], [more.also, '']]) if (name) this.need(name, options); if (more.pre) this.line(more.pre); if (more.thm) this.theorem(more.thm); };
    if (more.list) v.listed(more.list); else if (more.wrap) v.wrap(...more.wrap); else {
      let t = template; const lone = more.math && !mathAt(v.cm.state.doc, v.caret().pos);
      if (lone) t = t.includes('⏎') ? `\\[⏎${t}⏎\\]` : `$${t.trim()}$`;
      v.put(t, { block: more.block || lone && t.includes('⏎'), math: more.math });
    }
    need(); if (more.complete) setTimeout(() => v.deed('complete'), 30);
  },
  /** A sign of the panel, in a formula or by itself. */
  sign([command, , pkg, text]) {
    const v = this.view; if (!v || v.readOnly) return; const { pos } = v.caret(); const after = v.cm.state.sliceDoc(pos, pos + 1);
    const inMath = mathAt(v.cm.state.doc, pos); const word = /[A-Za-z]$/.test(command);
    if (text) v.insert(word ? `${command}{}` : command); else v.insert(inMath ? `${command}${word && /[A-Za-z]|^$/.test(after) ? ' ' : ''}` : `$${command}$`);
    if (pkg) this.need(pkg);
  },
  /** Changes a file of a project: in its editor when it is open, else on the disk. `make(text)` → a change or null. */
  async editFile(p, path, make) {
    const open = this.docs.find((d) => d.project === p && d.path === path && d.kind === 'tex');
    if (open) { if (open.view.readOnly) return false; const c = make(open.view.text()); if (!c) return false; open.view.edits(Array.isArray(c) ? c : [c]); this.learn(open); return true; }
    let text = p.text(path); let crlf = false; if (native.desktop) { const raw = textOf((await p.read(path)).bytes); crlf = /\r\n/.test(raw); text = raw.replace(/\r\n?/g, '\n'); }
    const c = make(text); if (!c) return false; const now = applied(text, Array.isArray(c) ? c : [c]);
    await p.write(path, new TextEncoder().encode(crlf ? now.replace(/\n/g, '\r\n') : now), true); p.set(path, now, p.files.find((f) => f.path === path)?.time ?? null);
    return true;
  },
  /** Sees to it that the main file loads a package. */
  need(name, options = '') { if (!name) return Promise.resolve(false); return this.preamble((t, p) => (p.info().packages.some((x) => x.name === name) || (name === 'graphicx' || name === 'xcolor' || name === 'amsmath' || name === 'hyperref') && p.info().class === 'beamer' ? null : packageInto(t, name, options))); },
  line(words) { return this.preamble((t) => lineInto(t, words, { late: true })); },
  theorem(name) {
    const w = THEOREMS[name]; if (!w) return this.need('amsthm'); const ko = hasHangul(this.wholeText());
    return this.preamble((t, p) => { if (p.info().class === 'beamer' || new RegExp(`\\\\newtheorem\\*?\\s*\\{${name}\\}`).test([...p.texts.values()].map((x) => x.text).join('\n'))) return null; const first = /\\newtheorem\s*\{(\w+)\}\s*\{[^}]*\}\s*(?:\[section\])?/.exec(t)?.[1]; return lineInto(t, `\\newtheorem{${name}}${first ? `[${first}]` : ''}{${w[ko ? 0 : 1]}}${first ? '' : '[section]'}`, { late: true }); });
  },
  preamble(make) {
    const p = this.project; if (!p || p.readOnly) return Promise.resolve(false); const main = p.main(this.doc?.path ?? ''); if (!main || !/\\documentclass/.test(p.text(main))) return Promise.resolve(false);
    // One after the other: two lines never go in at one place at once.
    this.lines = (this.lines ?? Promise.resolve()).then(() => this.editFile(p, main, (t) => make(t, p))).catch((error) => this.failed(error)); return this.lines;
  },
  find(replace) { this.finding ??= { text: '', with: '', case: false, word: false, regex: false, all: false }; const v = this.view; if (v?.hasSelection()) { const t = v.selection(); if (!t.includes('\n') && t.length < 80) this.finding.text = t; } this.panel('left', 'find'); this.panels.focusFind(replace); },
  async goTo() { const n = this.view.cm.state.doc.lines; const r = await this.form(T('줄로 가기', 'Go to a line'), 'goTo', [{ id: 'line', label: T(`줄 번호 (1–${n})`, `Line (1–${n})`), icon: 'lineNumbers', type: 'number', value: this.view.caret().line, min: 1, max: n }], { width: 400 }); if (r) this.view.go({ line: r.line }); },
  tidy() { const v = this.view; const t = v.text(); v.replace(this.mode === 'bib' ? call('bib_tidy', { text: t, sort: false }) : call('format', { text: t, indent: this.settings.indentSize, align: true, blank: 1 })); v.focus(); },
  async removeComments() {
    if (await this.confirm({ title: T('주석 지우기', 'Take the comments away'), message: T('이 파일의 주석을 모두 지울까요?', 'Take every comment out of this file?'), detail: T('되돌리기로 다시 살릴 수 있습니다.', 'Undo brings them back.'), icon: 'clearFormat', yes: T('지우기', 'Take away'), danger: true }) !== 'yes') return;
    let raw = false; const out = [];
    for (const l of this.view.text().split('\n')) { if (/\\begin\{(verbatim|lstlisting|minted|Verbatim)/.test(l)) raw = true; if (raw || /^%\s*!/.test(l)) out.push(l); else if (!/^\s*%/.test(l)) out.push(l.replace(/(?<!\\)((?:\\\\)*)%.*$/, '$1%')); if (/\\end\{(verbatim|lstlisting|minted|Verbatim)/.test(l)) raw = false; }
    this.view.replace(out.join('\n'));
  },
  /** The fonts of the computer: for the parts of the document, or for the selected words. */
  async fonts() {
    const p = this.project; const v = this.view; const main = p.main(); if (!main) { this.notice(T('주 파일이 없습니다', 'There is no main file'), 'warning'); return; }
    const { value: list } = await during(T('글꼴을 읽는 중', 'Reading the fonts'), '', () => p.ask('fonts', { anew: true })); const words = v.hasSelection() ? v.selection() : '';
    const r = await openWindow('fonts', { list, now: fontsOf(p.text(main)), words, web: !native.desktop }); if (!r) return;
    for (const [role, name] of Object.entries(r.fonts)) {
      if (name && !(FONT_ROLES[role][1] === 'fontspec' && setsKorean(p.info()))) await this.need(FONT_ROLES[role][1]);
      await this.preamble((t) => fontInto(t, role, name));
    }
    if (r.words) { const ko = hasHangul(words) || setsKorean(p.info()); await this.need(ko ? 'kotex' : 'fontspec'); if (this.view === v) v.wrap(`{\\fontspec{${r.words}}${ko ? `\\hangulfontspec{${r.words}}` : ''}`, '}'); }
    if ((p.own.engine || p.engineOf(main) || this.settings.engine) === 'pdflatex') this.notice(T('pdfLaTeX은 컴퓨터의 글꼴을 쓰지 못합니다. 내장 엔진, XeLaTeX, LuaLaTeX 가운데 하나로 바꾸세요', 'pdfLaTeX cannot use the fonts of the computer. Choose the built-in engine, XeLaTeX or LuaLaTeX'), 'warning');
  },
  async symbols() { const r = await openWindow('symbols', {}); if (r?.text) this.view.insert(r.text); },

  // ───────────────────────── what the caret stands in
  /** The things around the caret, from the inside out (item.js). */
  items() {
    const v = this.view; if (!v || this.mode !== 'tex') return []; const pos = v.caret().pos;
    if (this.known?.rev === v.rev && this.known.pos === pos && this.known.view === v && this.known.lang === getLanguage() && this.known.version === this.project.version) return this.known.list;
    const info = this.project.info(); const names = this.project.files.filter((f) => !f.dir).map((f) => f.path); const dir = (l) => l.map((f) => this.fromMain(this.project, f));
    const list = itemsAt(v.text(), pos, { labels: info.labels.map((l) => l.name), sources: info.sources.map((s) => s.key), pictures: dir(names.filter((f) => native.isPicture(f))), texs: dir(names.filter((f) => /\.tex$/i.test(f)).map((f) => f.replace(/\.tex$/i, ''))) });
    this.known = { rev: v.rev, pos, view: v, lang: getLanguage(), version: this.project.version, list }; return list;
  },
  /** One of the properties gets another value. */
  apply(answer) {
    const v = this.view; if (!v || v.readOnly || !answer) return;
    if (answer.rename) { this.renameLabel(...answer.rename); return; }
    const list = Array.isArray(answer) ? answer : answer.edits; if (list.length) v.edits(list);
    if (answer.need) this.need(answer.need); if (answer.theorem) { this.need('amsthm'); this.theorem(answer.theorem); }
  },
  /** A label gets another name, and so does everything that names it. */
  async renameLabel(from, to) {
    const p = this.project; const name = to.trim(); if (!name || name === from) return; if (/[{},\\%#~]/.test(name)) { this.notice(T('이름표에 쓸 수 없는 글자가 있습니다', 'A label cannot have these signs'), 'warning'); return; }
    if (p.info().labels.some((l) => l.name === name)) { this.notice(T('이미 있는 이름표입니다', 'There is a label of this name'), 'warning'); return; }
    let n = 0; const find = /\\(label|ref|eqref|autoref|cref|Cref|pageref|nameref|vref)\s*\{([^}]*)\}/g;
    for (const path of p.info().files) {
      if (await this.editFile(p, path, (t) => { const c = []; for (const m of t.matchAll(find)) { const base = m.index + m[0].length - 1 - m[2].length; let at = 0; for (const part of m[2].split(',')) { const k = part.trim(); if (k === from) { const a = base + at + part.indexOf(k); c.push({ from: a, to: a + k.length, insert: name }); } at += part.length + 1; } } n += c.length; return c.length ? c : null; }).catch(() => false)) this.panels.changed('edit');
    }
    this.notice(T(`이름표를 ${n}곳에서 바꿨습니다`, `The label was changed in ${n} places`), 'success');
  },
  level(by) { const x = this.items().find((i) => i.tools.includes('promote')); if (!x) return; const f = x.fields[0]; const i = HEADS.indexOf(f.value) + by; if (i >= 0 && i < HEADS.length) this.apply(f.set(HEADS[i])); },
  unwrap() {
    const x = this.items().find((i) => i.tools.includes('unwrap')); const v = this.view; if (!x) return;
    if (x.env) { v.edits([{ from: x.env.from, to: x.env.inner[0], insert: '' }, { from: x.env.inner[1], to: x.env.end, insert: '' }]); return; }
    const t = v.text().slice(x.from, x.to); const open = t.indexOf('{'); v.edits([{ from: x.from, to: x.from + open + 1, insert: '' }, { from: x.to - 1, to: x.to, insert: '' }]);
  },
  /** Rows and columns of the table or matrix around the caret. */
  cells(op) {
    const x = this.items().find((i) => i.tools.includes('rowAdd')); const v = this.view; if (!x) return; const e = x.env; const spec = ['tabular', 'tabularx', 'longtable', 'array'].includes(e.name) ? e.args[e.args.length - 1] : null;
    const r = changeCells(op, e.body, Math.max(0, v.caret().pos - e.inner[0]), spec?.text ?? null); if (!r) { this.notice(T('여기서는 할 수 없습니다', 'This cannot be done here'), 'warning'); return; }
    const shift = spec && r.spec !== null ? r.spec.length - spec.text.length : 0;
    v.edits([...(spec && r.spec !== null && r.spec !== spec.text ? [{ from: spec.from, to: spec.to, insert: r.spec }] : []), ...smaller(e.inner[0], e.body, r.body)], e.inner[0] + shift + r.at); v.focus();
  },
  async table(edit = false) {
    const v = this.view; const x = edit ? this.items().find((i) => i.tools.includes('editTable')) : null; const text = x ? v.text().slice(x.from, x.to) : ''; const given = x ? call('table_read', { text }) : null;
    if (x && !given) { this.notice(T('이 표는 편집기로 열 수 없습니다', 'This table cannot be opened in the editor'), 'warning'); return; }
    const chosen = !x && v.hasSelection() ? cellsOf(v.selection()) : null;
    const r = await openWindow('table', { given, rows: chosen?.length > 1 || chosen?.[0]?.length > 1 ? chosen : null }); if (!r) return;
    const out = call('table_write', { ...r, safe: false }).replace(/\n$/, '');
    if (x) v.edits([{ from: x.from, to: x.to, insert: out.replace(/\n(?=.)/g, `\n${/^[ \t]*/.exec(v.cm.state.doc.lineAt(x.from).text)[0]}`) }]); else v.put(out.replace(/#\{/g, '# {'), { block: true, plain: true });
    if (r.lines === 'book') this.need('booktabs'); if (/X/.test(r.align)) this.need('tabularx');
  },
  /** The formula editor, on the formula around the caret or on a new one. It stays open beside the document. */
  async formula() {
    if (this.formulaLabel) await native.emitTo(this.formulaLabel, 'dialog-close', {}).catch(() => {}); document.querySelector('.formula-dialog .dialog-close')?.click(); this.formulaLabel = null;
    const v = this.mode === 'tex' && !this.onStart && this.view && !this.view.readOnly ? this.view : null; const m = v && insideMath(v, v.caret().pos);
    this.formulaAt = m ? { view: v, from: m.from, words: v.cm.state.sliceDoc(m.from, m.to) } : null;
    await openWindow('formula', { tex: m ? m.tex.trim() : v?.hasSelection() ? v.selection() : '', kind: m ? m.env || (m.block ? 'display' : 'inline') : recallKind(), given: Boolean(m), own: Boolean(v) }, { onOpen: (label) => { this.formulaLabel = label; } });
    this.formulaLabel = null; if (v && this.view === v) v.focus();
  },
  /** What the formula editor hands over: in place of the formula it was opened on, or at the caret. */
  putFormula(r) {
    const old = r.given ? this.formulaAt : null; const v = old && this.docs.some((d) => d.view === old.view) ? old.view : this.view; if (!v || v.readOnly || this.mode !== 'tex' && !old) { this.notice(T('수식을 넣을 LaTeX 문서를 먼저 여세요', 'Open a LaTeX document to put the formula in'), 'warning'); return; }
    let from; let to; const text = v.text(); if (!r.given) try { localStorage.setItem('mylatex.formulaKind', r.kind); } catch { /* full */ }
    if (old) { from = text.startsWith(old.words, old.from) ? old.from : text.indexOf(old.words); if (from < 0) { this.notice(T('고치던 수식이 문서에서 바뀌어 커서 자리에 넣었습니다', 'The formula changed in the document; this one went in at the caret'), 'warning'); from = v.caret().pos; to = from; } else to = from + old.words.length; } else {
      const s = v.cm.state.selection.main; [from, to] = [s.from, s.to]; const m = insideMath(v, from);
      // Inside a formula only the inside goes in.
      if (m) { v.edits([{ from, to, insert: `${/\\[A-Za-z]+$/.test(text.slice(0, from)) && /^[A-Za-z]/.test(r.tex) ? ' ' : ''}${r.tex.trim()}` }]); return; }
    }
    const line = v.cm.state.doc.lineAt(from); const pad = /^\s*/.exec(line.text)[0]; const body = r.tex.trim().split(/\n|(?<=\\\\)\s+(?![^{]*\\end\{(?:[pbvB]?matrix|cases|array)\})/).map((l) => `${pad}  ${l.trim()}`).join('\n');
    const words = r.kind === 'inline' ? `$${r.tex.trim().replace(/\s*\n\s*/g, ' ')}$` : r.kind === 'display' ? `\\[\n${body}\n${pad}\\]` : `\\begin{${r.kind}}\n${body}\n${pad}\\end{${r.kind}}`;
    const lead = r.kind !== 'inline' && !old && line.text.slice(0, from - line.from).trim() ? `\n${pad}` : ''; const tail = r.kind !== 'inline' && !old && line.text.slice(Math.min(line.length, to - line.from)).trim() ? '\n' : ''; v.edits([{ from, to, insert: lead + words + tail }], from + lead.length + words.length);
    if (old) this.formulaAt = { view: v, from: from + lead.length, words };
    if (!['inline', 'display', 'equation', 'equation*'].includes(r.kind) || /\\(text|dfrac|tfrac|binom|overset|underset|xrightarrow|boxed|iint|tag|begin\{(p|b|v|B|V)?matrix|begin\{(cases|aligned))/.test(r.tex)) this.need('amsmath'); if (/\\(mathbb|mathfrak|nmid|lesssim|gtrsim|nexists|varnothing|therefore|because|varkappa|digamma)(?![A-Za-z])/.test(r.tex)) this.need('amssymb'); if (/\\textcolor/.test(r.tex)) this.need('xcolor');
  },
  /** Brings pictures of the computer into the project; → their paths within it. */
  async takePictures(files, p = this.project) {
    const out = []; const dirs = p.files.filter((f) => f.dir).map((f) => f.path); const dir = ['figures', 'images', 'figure', 'fig', 'img', 'pictures', 'graphics'].find((d) => dirs.includes(d)) ?? 'figures';
    begin(T('그림을 가져오는 중', 'Bringing in pictures'), '');
    try { for (const [i, f] of files.entries()) {
      counted(i, files.length, f.name ?? f.file?.name ?? native.baseName(f.path)); const at = f.path ? slashes(f.path) : ''; const top = `${slashes(p.root).toLowerCase()}/`; if (native.desktop && at.toLowerCase().startsWith(top)) { const rel = at.slice(top.length); if (['png', 'jpg', 'jpeg', 'pdf', 'eps', 'ps'].includes(native.extOf(rel))) { out.push(rel); continue; } }
      const { name, bytes } = await native.openBytes(f, 'picture'); const { name: as, bytes: data } = await forDocument(name, bytes);
      const clean = as.replace(/[\s%#&{}$~^\\,]+/g, '-'); let path = `${dir}/${clean}`; for (let n = 2; p.has(path); n += 1) path = `${dir}/${stem(clean)}-${n}.${native.extOf(clean)}`;
      await p.ask('write', { path }, data); out.push(path); p.files.push({ path, dir: false, size: data.length, time: Date.now() });
    } } finally { end(); }
    if (out.length) await p.load((path) => isSource(path)); return out;
  },
  async insertPicture(replace = false) {
    const files = await native.chooseFiles([{ name: T('그림 (PNG, JPG, PDF, EPS, SVG …)', 'Pictures (PNG, JPG, PDF, EPS, SVG …)'), extensions: native.PICTURE_TYPES }], { multiple: !replace }); if (!files.length) return;
    const list = await this.takePictures(files);
    if (replace) { const x = this.items().find((i) => i.tools.includes('replacePicture')); const f = x?.fields.find((y) => y.icon === 'file'); if (f && list[0]) this.apply(f.set(this.fromMain(this.project, list[0]))); return; }
    this.putPictures(list);
  },
  putPictures(paths) {
    const v = this.view; if (!v || !paths.length) return; const pad = '  ';
    const one = (path) => { const name = this.fromMain(this.project, path); const id = stem(path).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, ''); return `\\begin{figure}[htbp]\n${pad}\\centering\n${pad}\\includegraphics[width=.8\\linewidth]{${name}}\n${pad}\\caption{#{}}\n${pad}\\label{fig:${id}}\n\\end{figure}`; };
    v.put(paths.map(one).join('\n\n'), { block: true, plain: true }); this.need('graphicx');
  },
  /** Goes to the file, the label or the source that is named under the caret. */
  async openTarget() {
    const v = this.view; const p = this.project; const { line, column, text } = v.caret(); void line; const at = column - 1;
    const m = [...text.matchAll(/\\([A-Za-z]+)\*?(?:\[[^\]]*\])*\{([^}]*)\}(?:\{[^}]*\})?/g)].find((x) => at >= x.index && at <= x.index + x[0].length); if (!m) return; const [, cmd, inner] = m; const start = m.index + m[0].indexOf('{') + 1;
    let k = 0; const name = (inner.split(',').find((s) => { k += s.length + 1; return at - start < k; }) ?? inner).trim(); const info = p.info(); const main = p.main(this.doc.path);
    if (/^(href|url)$/.test(cmd)) { this.openLink(inner); return; }
    if (/ref$/i.test(cmd)) { const l = info.labels.find((x) => x.name === name); if (l) { await this.openIn(p, l.file, { from: l.from }); return; } }
    if (/cite/i.test(cmd)) { const s = info.sources.find((x) => x.key === name); if (s) { await this.openIn(p, s.file, { from: s.from }); return; } }
    const file = p.say('project_target', { main, path: this.doc.path, name }); if (file) await this.openIn(p, file); else this.notice(T(`찾을 수 없습니다: ${name}`, `Not found: ${name}`), 'warning');
  },
  packageHere() { const x = this.items().find((i) => i.tools.includes('packageSettings')); return (x?.fields[0]?.value ?? '').split(',')[0].trim(); },
  openLink(url) { if (/^(https?|mailto|tel|ftp):/i.test(url)) native.openExternal(url); else this.notice(T('이 주소는 열지 않습니다', 'This address is not opened'), 'warning'); },
  /** A source in the .bib file: a new one, or the given one with other fields. */
  async source(entry = null) {
    const p = this.project; const info = p.info(); const r = await openWindow('source', { entry, kinds: call('bib_kinds'), taken: info.sources.map((s) => s.key) }); if (!r) return;
    const words = r.list ? r.text.trim() : call('bib_write', r).trim(); let file = entry?.file ?? info.bibs[0] ?? p.files.find((f) => /\.bib$/i.test(f.path))?.path;
    if (entry) { await this.editFile(p, file, () => ({ from: entry.from, to: entry.to, insert: words })); this.panels.changed('edit'); return; }
    if (!file) { file = joined(folderOf(p.main(this.doc.path)), 'refs.bib'); await p.write(file, `${words}\n`); } else await this.editFile(p, file, (t) => ({ from: t.length, to: t.length, insert: `${t && !t.endsWith('\n') ? '\n' : ''}${t.trim() ? '\n' : ''}${words}\n` }));
    if (!info.bibs.length && /\\begin\s*\{document\}/.test(p.text(info.main))) { const has = /\\(bibliography|addbibresource)\s*\{/.test(p.text(info.main)); if (!has) await this.editFile(p, info.main, (t) => { const e = t.lastIndexOf('\\end{document}'); return e < 0 ? null : { from: e, to: e, insert: `\\bibliographystyle{plain}\n\\bibliography{${this.fromMain(p, file).replace(/\.bib$/, '')}}\n\n` }; }); }
    this.notice(T(`${file} 에 넣었습니다`, `Put into ${file}`), 'success'); this.panels.changed('edit');
  },
  cite(key) { const v = this.view; if (!v || this.mode !== 'tex') return; const x = this.items().find((i) => i.fields.some((f) => f.icon === 'key')); if (x) { const f = x.fields.find((y) => y.icon === 'key'); const have = f.value.split(',').map((s) => s.trim()).filter(Boolean); this.apply(f.set([...have.filter((k) => k !== key), key].join(','))); } else v.insert(`\\cite{${key}}`); },
  /** The shown Markdown as a LaTeX document in a project of its own. */
  async toLatex() { const d = this.doc; const text = d.view.text(); const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? stem(d.name); await this.create(stem(d.name), [['main.tex', call('from_markdown', { text, whole: true, title })]], native.desktop ? d.project.root : ''); },

  // ───────────────────────── view
  zoomed() { const v = this.pager; if (!v) return; if (this.doc.kind === 'tex') this.settings = { ...this.settings, previewZoom: v.zoom, previewMode: v.mode ?? '' }; else if (this.doc.kind === 'pdf') this.settings = { ...this.settings, zoom: v.zoom, zoomMode: v.mode ?? '' }; clearTimeout(this.zoomLate); this.zoomLate = setTimeout(() => storeSettings(store, this.settings), 300); renderZoom(); this.preview.bar(); },
  zoomTo(z) { if (this.pager) this.pager.setZoom(z); else if (typeof z === 'number') this.set({ editorSize: Math.round(14 * z) }); renderZoom(); this.barState(); },
  zoomStep(dir) { if (this.pager) this.pager.stepZoom(dir); else this.set({ editorSize: this.settings.editorSize + dir }); renderZoom(); },
  across(n) { this.pager?.setAcross?.(n); this.barState(); renderStatus(); },
  focusMode() { this.focused = !this.focused; this.render(); },
  fullscreen() { if (native.desktop) native.windowCommand('fullscreen'); else if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); },
  nextTheme() { this.set({ theme: nextThemeId(this.settings.theme) }); },
  themes() { const at = root.querySelector('[data-command="themeMenu"]') ?? root; showThemePicker(at, { theme: () => this.settings.theme, pick: (id) => this.set({ theme: id }), editCustom: () => this.settingsWindow('custom') }); },
  menu(name, anchorId) { const el = root.querySelector(`#tabs [data-command="${anchorId}"]`) ?? this.anchor ?? root; showMenu(this.menus.parts[name](), el, { key: name }); },

  // ───────────────────────── windows
  async print(from = null) {
    if (this.onStart) { if (!this.docs.length) return; this.home(); }
    const d = this.doc;
    if (d.kind === 'image') { const { picturePdf } = await import('./pictureview.js'); const made = call('open_pdf', {}, await picturePdf(d.view.img)); try { await openWindow('print', { engine: made.pdf, name: d.name, pages: 1, page: 0 }); } finally { call('close_pdf', { pdf: made.pdf }); } return; }
    if (from === null && d.kind === 'tex' && this.mode !== 'tex' && this.mode !== 'bib') { const { pdf, name } = await this.plainPdf(d); try { await openWindow('print', { engine: pdf.pdf, name, pages: pdf.pages.length, page: 0 }); } finally { call('close_pdf', { pdf: pdf.pdf }); } return; }
    const now = await this.readyPdf(); await openWindow('print', { engine: now.id, name: now.name, pages: now.pages, page: Math.min(from ?? now.page, now.pages - 1) });
  },
  /** A plain text or Markdown set as a small document, for printing. */
  async plainPdf(d) { const { typeset } = await import('./help.js'); return { pdf: await typeset(d.format.startsWith('m') ? d.view.text() : `\`\`\`\n${d.view.text()}\n\`\`\``, stem(d.name)), name: d.name }; },
  settingsWindow(tab = '', name = '') { return openWindow('settings', { tab, name }); },
  shortcuts() { return openWindow('shortcuts', { rows: shortcutRows() }); },
  about() { return openWindow('about', { version: VERSION }); },
  guide(doc) { return native.openGuideWindow(doc === 'guide' ? T('사용 설명서', "User's guide") : T('튜토리얼', 'Tutorial'), doc); },
  async tutorial() { const { startTutorial } = await import('./tutorial.js'); startTutorial(this); },
  share() { return this.account.share(this.project); },

  render() { renderChrome(); },
  barState() { renderBarState(); },
};
/** Words copied from a sheet (tabs) or kept with commas, as rows. */
const cellsOf = (t) => { const sep = t.includes('\t') ? '\t' : t.includes('|') ? '|' : ','; return t.trim().split('\n').map((l) => l.replace(/^\s*\|(.*)\|\s*$/, '$1').split(sep).map((c) => c.trim())).filter((r) => !r.every((c) => /^:?-+:?$/.test(c))); };
/** "1-3, 5" as page numbers from 0. */
const pick = (s, n) => s.split(/[,;]/).flatMap((p) => { const [a, b] = p.split('-').map((x) => Number(x)); if (!a) return []; const to = Math.min(n, b || a); return Array.from({ length: Math.max(0, to - a + 1) }, (_, i) => a - 1 + i); });
const applied = (t, list) => [...list].sort((a, b) => b.from - a.from).reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), t);
/** The part of a text that is another one, as a change. */
function smaller(at, old, now) { let a = 0; const most = Math.min(old.length, now.length); while (a < most && old[a] === now[a]) a += 1; let b = 0; while (b < most - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b += 1; return a === old.length && a === now.length ? [] : [{ from: at + a, to: at + old.length - b, insert: now.slice(a, now.length - b) }]; }
/** "C:/a/b/../c" without the steps up. */
/** What stands in the braces of the first \\name of a text is put anew; braces in it are counted. */
function written(text, name, how) {
  const m = new RegExp(`\\\\${name}(?:\\[[^\\]]*\\])?\\{`).exec(text); if (!m) return text;
  const from = m.index + m[0].length; let z = from; for (let deep = 1; z < text.length; z += 1) { const c = text[z]; if (c === '\\') z += 1; else if (c === '{') deep += 1; else if (c === '}') { deep -= 1; if (!deep) break; } }
  return text.slice(0, from) + how(text.slice(from, z)) + text.slice(z);
}
function tidyAbsolute(p) { const lead = /^([A-Za-z]:\/|\/\/|\/)?/.exec(p)[0]; return lead + tidyPath(p.slice(lead.length)); }
/** Pictures the engine does not know become PNG files. */
async function forDocument(name, bytes) {
  const e = native.extOf(name);
  if (!['webp', 'svg', 'gif', 'bmp'].includes(e)) return { name, bytes };
  const img = new Image(); const url = URL.createObjectURL(new Blob([bytes], { type: native.pictureMime(name) }));
  try {
    img.src = url; await img.decode();
    const k = e === 'svg' ? Math.max(1, 2000 / (img.naturalWidth || 300)) : 1;
    const c = Object.assign(document.createElement('canvas'), { width: Math.round((img.naturalWidth || 300) * k), height: Math.round((img.naturalHeight || 150) * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { name: `${stem(name)}.png`, bytes: native.fromBase64(c.toDataURL('image/png').split(',')[1]) };
  } catch { throw new Error(T(`읽을 수 없는 그림입니다: ${name}`, `The picture cannot be read: ${name}`)); } finally { URL.revokeObjectURL(url); }
}

// ───────────────────────── the shell
const tip = (cmd) => { const k = keyOf(cmd); return `${cmd.label.replace(/…$/, '')}${k ? ` (${keyLabel(k)})` : ''}`; };
const toolButton = (id, cls = '') => { const cmd = app.commands[id]; return `<button class="tool-button ${cls}" data-command="${id}" title="${esc(tip(cmd))}" aria-label="${esc(cmd.label)}">${id === 'language' ? switchFlag(getLanguage()) : icon(cmd.icon)}</button>`; };
const split = (id, menu) => `<span class="split-button color-split">${toolButton(id)}<button class="tool-button split-arrow" data-open-menu="${menu}" data-for="${id}" title="${esc(app.commands[id].label)}" aria-label="${esc(app.commands[id].label)} ▾" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
const drop = (menu, glyph, name) => `<button class="tool-button drop-button" data-open-menu="${menu}" data-for="i_inline" title="${esc(name)}" aria-label="${esc(name)}" aria-haspopup="true">${icon(glyph)}${icon('chevronDown', 'icon tiny')}</button>`;
const part = (x) => (x.startsWith('<') ? x : x.startsWith('*') ? split(...x.slice(1).split(':')) : toolButton(x));
const group = (ids) => `<div class="tool-group">${ids.map(part).join('')}</div>`;
const groups = (list) => list.map((g) => (typeof g === 'string' ? g : group(g))).join('<span class="tool-sep" aria-hidden="true"></span>');
const zoomBox = () => `<span class="stepper toolbar-zoom" title="${esc(T('확대/축소', 'Zoom'))}"><button class="tool-button stepper-button-tool" data-command="zoomOut" title="${esc(tip(app.commands.zoomOut))}" aria-label="${esc(app.commands.zoomOut.label)}">${icon('minus')}</button><input class="stepper-value" id="zoom-value" type="text" inputmode="numeric" aria-label="${esc(T('확대/축소', 'Zoom'))}"/><button class="tool-button stepper-button-tool" data-command="zoomIn" title="${esc(tip(app.commands.zoomIn))}" aria-label="${esc(app.commands.zoomIn.label)}">${icon('plus')}</button></span>`;

function renderShell() {
  closeThemePicker();
  const els = app.docs.map((d) => d.el);
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <div id="main-view">
        <div id="formatbar" role="toolbar" aria-label="${esc(T('빠른 입력', 'Quick input'))}"></div>
        <div id="editor-grid">
          <aside id="left-panel" class="side-panel" aria-label="${esc(T('도구', 'Tools'))}"></aside>
          <div class="splitter vertical panel-split" data-split="left" role="separator" aria-orientation="vertical" title="${esc(T('패널 너비 조절', 'Width of the panel'))}"></div>
          <section id="center">
            <div id="tabs"></div>
            <div id="message-bar" hidden></div>
            <div id="doc-row"><div id="doc-host"></div><div class="splitter vertical preview-split" data-split="preview" role="separator" aria-orientation="vertical" title="${esc(T('미리보기 너비 조절', 'Width of the preview'))}"></div><section id="preview-pane" aria-label="${esc(T('미리보기', 'Preview'))}"></section></div>
            <div class="splitter bottom-split" data-split="bottom" role="separator" aria-orientation="horizontal" title="${esc(T('패널 높이 조절', 'Height of the panel'))}"></div>
            <section id="bottom-panel" aria-label="${esc(T('아래쪽 패널', 'Bottom panel'))}"></section>
            <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${esc(T('놓으면 파일을 엽니다', 'Drop to open the file'))}</span></div></div>
          </section>
          <div class="splitter vertical panel-split" data-split="right" role="separator" aria-orientation="vertical" title="${esc(T('패널 너비 조절', 'Width of the panel'))}"></div>
          <aside id="right-panel" class="side-panel" aria-label="${esc(T('속성', 'Properties'))}"></aside>
        </div>
        <footer id="statusbar" role="status"></footer>
      </div>
      <div id="start-page" hidden></div>
    </main>
    <div class="resize-grip ${native.desktop ? '' : 'static'}" ${native.desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${esc(T('창 크기 조절', 'Size of the window'))}">${GRIP}</div>`;
  mountProgress(root);
  root.querySelector('#doc-host').append(...els);
  app.start.mount(root.querySelector('#start-page'));
  app.preview.mount(root.querySelector('#preview-pane'));
  app.panels.mount();
  if (app.onStart) app.start.render();
  root.querySelector('#start-page').hidden = !app.onStart;
  root.querySelector('#main-view').hidden = app.onStart;
  barKind = '';
  renderChrome();
  if (app.onStart) app.start.shown();
}

let barKind = '';
function renderBars() {
  const kind = app.onStart ? 'start' : app.mode;
  if (barKind === kind) return;
  barKind = kind;
  const files = ['new', 'open', 'save', 'print']; const edit = [['undo', 'redo'], ['cut', 'copy', 'paste'], ['find']]; const typeset = ['build', 'buildStop', 'syncForward', 'preview', 'previewWindow'];
  const left = {
    start: [['new', 'open', 'print']],
    tex: [files, ...edit, typeset, ['editFormula', 'tidy']], bib: [files, ...edit, ['addSource', 'tidy'], typeset], md: [files, ...edit, ['toLatex'], typeset], text: [files, ...edit, typeset],
    pdf: [['new', 'open', 'saveAs', 'print'], ['areaSelect', 'copy', 'areaSave', 'find'], ['exportPs', 'exportEps', 'exportPng'], ['zoomWidth', 'zoomPage', 'onePage', 'twoPages'], zoomBox()], image: [['new', 'open', 'saveAs', 'print'], ['copy'], ['zoomPage'], zoomBox()],
  }[kind];
  root.querySelector('#toolbar').innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">${groups(left)}</div><span class="grow"></span><div class="toolbar-right tool-group">${app.server && !app.server.local ? toolButton('share') + toolButton('account') : ''}${toolButton('aiPanel')}<span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${esc(app.commands.themeMenu.label)}" aria-label="${esc(app.commands.themeMenu.label)}" aria-haspopup="true">${icon('chevronDown')}</button></span>${['language', 'settings', 'about'].map((id) => toolButton(id)).join('')}</div></div>`;
  const bar = root.querySelector('#formatbar');
  bar.hidden = kind !== 'tex';
  if (kind === 'tex') {
    bar.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left"><div class="tool-group format-fields"><select id="fb-head" class="fb-style" data-icon="heading" title="${esc(T('제목 단계', 'Heading'))}" aria-label="${esc(T('제목 단계', 'Heading'))}"><option value="">${esc(T('본문', 'Text'))}</option>${HEADS.map((h) => `<option value="${h}">${esc(headName(h))}</option>`).join('')}</select></div>
      <span class="tool-sep" aria-hidden="true"></span>${groups([['i_bold', 'i_italic', 'i_underline', 'i_mono', 'fonts', '*i_color:colors'], ['i_itemize', 'i_enumerate', 'i_center'], ['i_inline', 'i_display', 'i_equation', 'i_align'], ['i_frac', 'i_sqrt', 'i_pow', 'i_low', 'i_sum', 'i_int', 'i_pmatrix'], [drop('greek', 'sign:α', T('그리스 문자', 'Greek')), drop('relations', 'sign:≤', T('관계 기호', 'Relations')), drop('arrows', 'sign:→', T('화살표', 'Arrows'))], ['i_picture', '*i_table:tableGrid', 'i_listing'], ['i_cite', 'i_ref', 'i_label', 'i_footnote', 'i_link', 'i_comment']])}</div></div>`;
  }
  requestAnimationFrame(minimum);
}
/** The window never gets narrower than its bars. */
let least = 0;
function minimum() {
  const need = Math.max(...['#toolbar', '#formatbar'].map((q) => { const bar = root.querySelector(q); const inner = bar?.querySelector('.toolbar-inner'); if (!inner || bar.hidden || !bar.offsetWidth) return 0; return [...inner.querySelectorAll('.toolbar-left, .toolbar-right')].reduce((s, el) => s + [...el.children].reduce((w, c) => w + c.getBoundingClientRect().width + 6, 0), 40); }), menuWidth());
  const w = Math.ceil(Math.max(900, need));
  if (Math.abs(w - least) > 4) { least = w; native.setMinimumSize(Math.round(w * uiZoom()), Math.round(600 * uiZoom())); }
  app.least = least;
}
const menuWidth = () => [...root.querySelector('#menubar').children].reduce((w, el) => w + (el.classList.contains('menubar-drag') || el.classList.contains('titlebar-doc') ? 0 : el.getBoundingClientRect().width + 4), 60);

function renderChrome() {
  const s = app.settings;
  const c = root.classList;
  c.toggle('on-start', app.onStart); c.toggle('left-closed', !s.leftOpen || app.focused); c.toggle('right-closed', !s.rightOpen || app.focused); c.toggle('bottom-closed', !s.bottomOpen || app.focused);
  c.toggle('no-status', !s.showStatusBar); c.add('no-ruler'); c.toggle('focus-mode', app.focused); c.toggle('no-formatbar', app.mode !== 'tex');
  c.toggle('with-preview', app.preview.beside());
  const most = Math.max(240, Math.floor(root.clientWidth * 0.4));
  root.style.setProperty('--left-width', `${Math.min(most, s.leftWidth)}px`); root.style.setProperty('--right-width', `${Math.min(most, s.rightWidth)}px`); root.style.setProperty('--bottom-height', `${s.bottomHeight}px`); root.style.setProperty('--preview-share', `${s.previewShare}%`);
  renderMenubar(); renderBars(); renderBarState(); renderTabs(); messageBar();
  if (!app.onStart) app.panels.render();
  renderStatus(); renderZoom();
  const d = app.onStart ? null : app.doc;
  native.setWindowTitle(d ? `${app.dirty(d) ? '● ' : ''}${d.name} — MyLaTeX` : `MyLaTeX v${VERSION}`);
}
const where = (d) => d.file ?? (d.project ? `${d.project.name} / ${d.path}` : d.name);
function renderMenubar() {
  const d = app.onStart ? null : app.doc;
  const window_ = (id, glyph, name) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`;
  const panel = (id) => { const cmd = app.commands[id]; const on = cmd.checked(); return `<button class="titlebar-button ${on ? 'active' : ''}" data-command="${id}" aria-pressed="${on}" title="${esc(tip(cmd))}" aria-label="${esc(cmd.label)}">${icon(cmd.icon)}</button>`; };
  const open = menuKey();
  root.querySelector('#menubar').innerHTML = `<div class="app-brand" data-window-drag title="MyLaTeX v${VERSION}"><img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag/><span class="app-brand-name" data-window-drag>MyLaTeX</span><span class="app-brand-version" data-window-drag>v${VERSION}</span></div>
    <button class="menubar-item menubar-home ${app.onStart ? 'current' : ''}" data-command="home" title="${esc(T('시작 화면', 'Start page'))}" aria-pressed="${app.onStart}">${icon('home')}<span>${esc(T('홈', 'Home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>
    ${Object.entries(app.menus.bar).map(([id, [name, glyph]]) => `<button class="menubar-item ${open === id ? 'open' : ''}" data-menu="${id}" role="menuitem" aria-haspopup="true" title="${esc(name)}">${icon(glyph)}<span>${esc(name)}</span></button>`).join('')}
    ${d ? `<span class="titlebar-doc ${app.dirty(d) ? 'dirty' : ''}" data-window-drag title="${esc(where(d))}">${icon(fileIcon(d.name), 'icon tiny')}<span class="titlebar-doc-name" data-window-drag>${esc(d.project ? `${d.project.name} / ${d.path}` : d.name)}</span><span class="titlebar-doc-dirty" aria-hidden="true">●</span></span>` : ''}<div class="menubar-drag" data-window-drag></div>
    ${d ? `<div class="titlebar-panels" role="group">${['leftPanel', 'bottomPanel', 'rightPanel'].map(panel).join('')}</div>` : ''}
    ${native.desktop ? `<div class="window-controls">${window_('minimize', 'winMinimize', T('최소화', 'Minimize'))}${window_('maximize', app.maximized ? 'winRestore' : 'winMaximize', app.maximized ? T('이전 크기로', 'Restore') : T('최대화', 'Maximize'))}${window_('close', 'winClose', T('닫기', 'Close'))}</div>` : ''}`;
}
function openMenu(id) {
  const button = root.querySelector(`[data-menu="${id}"]`);
  if (!button) return;
  const names = Object.keys(app.menus.bar);
  showMenu(app.menus.bar[id][2](), button, { key: id, onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')), onSide: (dir) => openMenu(names[(names.indexOf(id) + dir + names.length) % names.length]), onSwitch: openMenu });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}
function renderTabs() {
  const host = root.querySelector('#tabs');
  const more = [['tabLeft', -1, 'chevronLeft', T('왼쪽 탭', 'Tabs to the left')], ['tabRight', 1, 'chevronRight', T('오른쪽 탭', 'Tabs to the right')]];
  const names = app.docs.map((d) => d.name);
  const label = (d) => (names.filter((n) => n === d.name).length > 1 && d.project ? `${d.project !== app.project ? d.project.name : folderOf(d.path).split('/').pop() || d.project.name}/${d.name}` : d.name);
  host.innerHTML = `<div class="tab-strip" role="tablist">${app.docs.map((d) => `<div class="tab ${d === app.doc ? 'active' : ''} ${app.dirty(d) ? 'dirty' : ''}" data-tab="${d.id}" role="tab" aria-selected="${d === app.doc}" title="${esc(where(d))}">${icon(fileIcon(d.name), 'icon tiny')}<span class="tab-name">${esc(label(d))}</span><span class="tab-dirty" aria-hidden="true">●</span><button class="tab-close" data-tab-close="${d.id}" title="${esc(T('닫기', 'Close'))}" aria-label="${esc(T('닫기', 'Close'))}">${icon('close')}</button></div>`).join('')}</div>
    <span class="tab-tools">${more.map(([, dir, glyph, name]) => `<button class="tab-scroll" data-tab-scroll="${dir}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`).join('')}<button class="tab-add" data-command="newMenu" title="${esc(T('새로 만들기', 'New'))}" aria-label="${esc(T('새로 만들기', 'New'))}">${icon('plus')}</button></span>`;
  const strip = host.querySelector('.tab-strip');
  strip.addEventListener('scroll', tabScroll, { passive: true });
  strip.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  tabScroll();
}
function tabScroll() { const strip = root.querySelector('.tab-strip'); const [a, b] = root.querySelectorAll('[data-tab-scroll]'); if (!strip || !a) return; a.disabled = strip.scrollLeft <= 0; b.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1; }
function markTab(doc) { const on = app.dirty(doc); root.querySelector(`[data-tab="${doc.id}"]`)?.classList.toggle('dirty', on); if (doc !== app.doc) return; const t = root.querySelector('.titlebar-doc'); if (t && t.classList.contains('dirty') !== on) { t.classList.toggle('dirty', on); native.setWindowTitle(`${on ? '● ' : ''}${doc.name} — MyLaTeX`); } }

function renderBarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], #formatbar [data-command], #toolbar [data-for], #formatbar [data-for]')) {
    const cmd = app.commands[el.dataset.command ?? el.dataset.for];
    if (!cmd) continue;
    el.disabled = !usable(app, cmd);
    if (el.dataset.for || !cmd.checked) continue;
    const on = !el.disabled && Boolean(cmd.checked());
    el.classList.toggle('active', on); el.setAttribute('aria-pressed', String(on));
  }
  const head = root.querySelector('#fb-head');
  if (head && app.view) { const now = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/.exec(app.view.caret().text)?.[1] ?? ''; if (head.value !== now) setSelectValue(head, now); }
}
const zoomNow = () => { const d = app.onStart ? null : app.doc; return d ? (app.pager ? app.pager.zoom : app.settings.editorSize / 14) : 1; };
function renderZoom() {
  const z = app.doc && !app.onStart ? `${Math.round(zoomNow() * 100)}%` : '';
  const a = root.querySelector('#zoom-value'); if (a && document.activeElement !== a) a.value = z;
  const b = root.querySelector('.status-zoom-value'); if (b) b.textContent = z;
}
/** What the engine says while it works. */
export function stepText(step) {
  const [what, name = '', done, all] = String(step).split(' '); const share = Number(all) > 0 ? ` ${Math.round(Number(done) / Number(all) * 100)}%` : '';
  return { package: T(`패키지 ${name} 설치 중`, `Installing ${name}`), download: name === 'catalogue' ? T(`패키지 목록 받는 중${share}`, `Fetching the catalogue${share}`) : T(`${name} 받는 중${share}`, `Fetching ${name}${share}`), try: T(`${name} 시험 중`, `Trying ${name}`), picture: T(`그림 바꾸는 중: ${step.slice(8)}`, `Picture: ${step.slice(8)}`), bibtex: T('문헌 정리 중', 'Sources'), index: T('찾아보기 만드는 중', 'Index'), run: T('조판하는 중', 'Typesetting') }[what] ?? T('조판하는 중', 'Typesetting');
}
function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const d = app.onStart ? null : app.doc; const p = app.project;
  const item = (glyph, text, title, cmd = '', cls = '') => (cmd ? `<button class="status-item ${cls}" data-command="${cmd}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></button>` : `<span class="status-item ${cls}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></span>`);
  const list = [];
  if (d?.kind === 'tex') {
    const c = d.view.caret(); const l = app.problems(p); const errors = l.filter((x) => x.level === 'error').length; const warnings = l.filter((x) => x.level === 'warning').length;
    list.push(item('position', T(`${c.line}줄 ${c.column}칸`, `Line ${c.line}, column ${c.column}`), T('줄과 칸 (눌러서 찾아가기)', 'Line and column (press to go to one)'), 'goTo'));
    list.push(item(errors ? 'error' : warnings ? 'warning' : 'check', errors || warnings ? `${errors} / ${warnings}` : T('문제 없음', 'No problems'), T(`오류 ${errors}개, 경고 ${warnings}개 — 눌러서 다음 문제로`, `${errors} errors, ${warnings} warnings — press for the next`), 'problemNext', errors ? 'error' : ''));
    if (p?.busy) list.push(item('hourglass', stepText(p.step), T('누르면 멈춥니다', 'Press to stop'), 'buildStop', 'modified working')); else if (p?.report) list.push(item('speed', `${ENGINE[p.report.engine] ?? p.report.engine} · ${p.report.seconds.toFixed(1)} s`, T('마지막 조판', 'The last run'), 'showLog'));
    if (p?.main(d.path) && p.main(d.path) !== d.path) list.push(item('star', p.main(d.path), T('이 파일을 조판합니다', 'This file is typeset'), 'mainFile'));
    if (d.view.shared) { const others = (p.people ?? []).filter((x) => x.id !== app.live?.id); list.push(item(app.live?.on ? 'globe' : 'warning', app.live?.on ? (others.length ? T(`함께 쓰는 사람 ${others.length}명`, `${others.length} more here`) : T('저장됨', 'Saved')) : T('연결 끊김', 'No connection'), others.map((x) => x.name).join(', ') || T('쓰는 대로 저장됩니다', 'Saved as you write'), '', app.live?.on ? '' : 'modified')); }
    if (d.view.readOnly) list.push(item('lock', T('읽기 전용', 'Read only'), T('읽기 전용', 'Read only'), '', 'modified'));
  } else if (d?.kind === 'pdf') list.push(item('pagesPanel', `${(d.view.current ?? 0) + 1} / ${d.view.sizes.length} ${T('쪽', 'pages')}`, T('쪽', 'Page')));
  else if (d) list.push(item('picture', d.view.about(), T('그림 크기', 'Size of the picture')));
  else list.push(item('home', T('시작 화면', 'Start page'), ''));
  if (d) list.push(item(fileIcon(d.name), d.format.toUpperCase(), T('파일 형식', 'File format')));
  const m = app.message;
  if (m) list.push(`<span class="status-notice ${m.kind}">${icon({ error: 'error', warning: 'warning', success: 'check' }[m.kind] ?? 'info')}<span>${esc(m.text)}</span></span>`);
  const views = d ? `<span class="status-views">${(d.kind === 'pdf' ? ['onePage', 'twoPages', 'zoomWidth', 'zoomPage'] : d.kind === 'tex' ? ['preview', 'previewWindow'] : []).map((id) => { const cmd = app.commands[id]; return `<button class="status-item ${cmd.checked() ? 'active' : ''}" data-command="${id}" title="${esc(tip(cmd))}" aria-label="${esc(cmd.label)}">${icon(cmd.icon)}</button>`; }).join('')}</span>` : '';
  const zoom = d ? `<span class="stepper status-zoom"><button class="stepper-button" data-command="zoomOut" title="${esc(tip(app.commands.zoomOut))}" aria-label="${esc(app.commands.zoomOut.label)}">${icon('minus')}</button><button class="stepper-value status-zoom-value" data-command="zoom100" title="100%">${Math.round(zoomNow() * 100)}%</button><button class="stepper-button" data-command="zoomIn" title="${esc(tip(app.commands.zoomIn))}" aria-label="${esc(app.commands.zoomIn.label)}">${icon('plus')}</button></span>` : '';
  const html = `${list.join('')}<span class="grow"></span>${views}${zoom}<span class="status-grip-space"></span>`;
  if (bar.said !== html) { bar.said = html; bar.innerHTML = html; }
}
export const ENGINE = { tectonic: 'Tectonic', pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };
/** Something about the shown file that has to be decided. */
function messageBar() {
  const bar = root.querySelector('#message-bar'); if (!bar) return; const d = app.onStart ? null : app.doc;
  const told = d?.outside !== undefined && d?.outside !== null ? { glyph: 'warning', text: T('다른 프로그램이 이 파일을 바꿨습니다', 'Another program changed this file'), acts: [['take', 'refresh', T('그 내용으로 바꾸기', 'Take its text')], ['keep', 'edit', T('내 글 그대로 두기', 'Keep mine')]] } : d?.kind === 'tex' && d.project.readOnly ? { glyph: 'lock', text: T('보기만 할 수 있는 프로젝트입니다', 'You may only read this project'), acts: [] } : null;
  const key = told ? told.text : ''; if (bar.said === key) return; bar.said = key; bar.hidden = !told;
  bar.innerHTML = told ? `${icon(told.glyph)}<span class="grow">${esc(told.text)}</span>${told.acts.map(([id, glyph, name]) => `<button class="small-button" data-message="${id}" title="${esc(name)}">${icon(glyph)}<span>${esc(name)}</span></button>`).join('')}` : '';
}

// ───────────────────────── keys
/** The name of a pressed key, as the commands write it. */
function pressed(e) {
  const code = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit(\d)$/.exec(e.code)?.[1] ?? { BracketLeft: '[', BracketRight: ']', Comma: ',', Minus: '-', Equal: '=', Slash: '/', NumpadAdd: 'Num+', NumpadSubtract: 'Num-', Escape: 'Esc', Space: 'Space' }[e.code] ?? e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${code}`;
}
let keyMap = null; let chord = null;
function keys() {
  if (keyMap) return keyMap;
  keyMap = new Map();
  for (const cmd of Object.values(app.commands)) for (const k of (cmd.key ?? '').split(' | ').map((x) => x.trim()).filter(Boolean)) { if (!keyMap.has(k)) keyMap.set(k, []); keyMap.get(k).push(cmd); }
  // Of two commands on one key, the one for a special place comes first.
  for (const l of keyMap.values()) l.sort((a, b) => Number(Boolean(b.when)) - Number(Boolean(a.when)));
  return keyMap;
}
/** Keys the text editor and the browser see to themselves. */
const OWN = ['Ctrl+X', 'Ctrl+C', 'Ctrl+V', 'Ctrl+A', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z'];
function keydown(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key) || event.isComposing) return false;
  const key = pressed(event);
  const map = keys();
  if (chord) { const full = `${chord}, ${key.replace(/^Ctrl\+/, '')}`; chord = null; app.message = null; renderStatus(); const cmd = map.get(full)?.find((x) => usable(app, x)); if (cmd) app.act(cmd.id); return true; }
  if (key === 'Esc' && app.focused) { app.focusMode(); return true; }
  if (key.length === 1 || OWN.includes(key)) return false;
  const cmd = map.get(key)?.find((x) => usable(app, x));
  if (cmd) { app.act(cmd.id); return true; }
  if ([...map.keys()].some((k) => k.startsWith(`${key}, `))) { chord = key; app.notice(`${key} … ${T('다음 글쇠를 누르세요', 'press the next key')}`); return true; }
  return false;
}
function shortcutRows() {
  const rows = [];
  for (const [, [name,, items]] of Object.entries(app.menus.bar)) {
    const list = [];
    const walk = (l) => { for (const x of l) if (x !== 'sep') { if (x.items) walk(x.items); else if (x.id && app.commands[x.id]?.key) list.push([x.label.replace(/…$/, ''), app.commands[x.id].key.split(' | ').map((k) => keyOf({ key: k })).join('  ·  '), app.commands[x.id].icon]); } };
    walk(items());
    if (list.length) rows.push([name, list.filter((x, i) => list.findIndex((y) => y[0] === x[0]) === i)]);
  }
  rows.push([T('글과 미리보기', 'Text and preview'), [[T('자동 완성 고르기', 'Take what is offered'), 'Tab  ·  Enter', 'bulb'], [T('다음/이전 채울 곳', 'Next / previous place to fill in'), 'Tab  ·  Shift+Tab', 'stepForward'], [T('여러 곳에 커서 두기', 'Several carets'), 'Alt+Click', 'pointer'], [T('미리보기에서 원문으로', 'From the preview to the text'), 'Ctrl+Click', 'mdSync'], [T('미리보기 확대/축소', 'Zoom the preview'), 'Ctrl+Wheel', 'zoomIn'], [T('미리보기에서 영역 고르기', 'Choose an area of a page'), 'Alt+Drag', 'areaSelect']]]);
  return rows;
}

// ───────────────────────── events
function wire() {
  root.addEventListener('mousedown', (event) => {
    // The bars leave the caret where it is.
    if (event.target.closest('#menubar, #toolbar, #formatbar, #statusbar, .side-panel, #bottom-panel, #tabs, .preview-bar') && !event.target.closest('input, textarea, select, [contenteditable], .splitter, [draggable="true"], .selectable')) event.preventDefault();
    const drag = event.target.closest('[data-window-drag]');
    if (drag && event.button === 0 && event.detail === 1 && native.desktop) native.windowDrag();
    const grip = event.target.closest('[data-resize-grip]');
    if (grip && native.desktop) native.windowDrag('SouthEast');
    const bar = event.target.closest('[data-split]');
    if (bar) resizePanel(event, bar.dataset.split);
    const tab = event.target.closest('[data-tab]');
    if (tab && event.button === 1) { event.preventDefault(); app.close(app.docs.find((d) => d.id === Number(tab.dataset.tab))); }
  });
  root.addEventListener('dblclick', (event) => { if (event.target.closest('[data-window-drag]') && native.desktop) native.windowCommand('maximize'); });
  root.addEventListener('click', (event) => {
    const at = (q) => event.target.closest(q);
    let el;
    if ((el = at('[data-tab-close]'))) { app.close(app.docs.find((d) => d.id === Number(el.dataset.tabClose))); return; }
    if ((el = at('[data-command]'))) { if (!el.disabled && !el.closest('#start-page')) app.act(el.dataset.command, el); return; }
    if ((el = at('[data-open-menu]'))) { if (el.dataset.openMenu === 'tableGrid') tableGrid(el); else { const m = app.menus.parts[el.dataset.openMenu]; if (m) showMenu(m(), el, { key: el.dataset.openMenu }); } return; }
    if ((el = at('[data-message]'))) { const d = app.doc; if (el.dataset.message === 'take') { d.view.replace(d.outside); d.view.markSaved(d.outside); } d.outside = null; app.render(); return; }
    if ((el = at('[data-menu]'))) { if (menuKey() === el.dataset.menu) closeMenu(); else openMenu(el.dataset.menu); return; }
    if ((el = at('[data-tab]'))) { const d = app.docs.find((x) => x.id === Number(el.dataset.tab)); if (d !== app.doc) app.show(d); return; }
    if ((el = at('[data-tab-scroll]'))) { root.querySelector('.tab-strip').scrollBy({ left: Number(el.dataset.tabScroll) * 180, behavior: 'smooth' }); return; }
    if ((el = at('[data-window]'))) { if (el.dataset.window === 'close') app.exit(); else native.windowCommand(el.dataset.window); }
  });
  root.addEventListener('pointerover', (event) => { const m = event.target.closest('[data-menu]'); if (m && menuKey() && Object.hasOwn(app.menus.bar, menuKey()) && menuKey() !== m.dataset.menu && !menusInWindow()) openMenu(m.dataset.menu); });
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const tab = event.target.closest('[data-tab]');
    if (tab) { const d = app.docs.find((x) => x.id === Number(tab.dataset.tab)); if (d !== app.doc) app.show(d); showMenu(app.menus.list('save', 'saveAs', 'mainFile', 'sep', ...(native.desktop ? ['reveal', 'sep'] : []), 'close', 'closeOthers', 'closeAll').filter((x) => x === 'sep' || !x.disabled), { left: event.clientX, top: event.clientY }); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.id === 'fb-head') app.view.heading(el.value);
    if (el.id === 'zoom-value') { const n = parseFloat(el.value); if (n) app.zoomTo(clamp(n / 100, 0.1, 5)); el.blur(); }
  });
  root.addEventListener('focusin', (event) => { if (event.target.matches?.('.stepper-value')) event.target.select?.(); });
  root.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches?.('.stepper-value')) event.target.blur(); });
  // Keys outside the text (the start page, a panel): commands still work.
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || dialogOpen() || event.isComposing) return;
    const field = event.target.closest?.('input, textarea, select, [contenteditable]');
    if (field && !(event.ctrlKey && ['s', 'o', 'p', 'f', 'h'].includes(event.key.toLowerCase())) && !/^F\d+$/.test(event.key)) return;
    if (!field && !event.ctrlKey && !event.altKey && !/^(F\d+|Escape)$/.test(event.key)) return;
    if (keydown(event)) event.preventDefault();
  });
  addEventListener('resize', () => { if (!app.onStart) renderChrome(); });
  addEventListener('focus', () => { if (native.desktop) for (const p of app.projects.values()) app.freshen(p); });
  document.addEventListener('wheel', (event) => { if (event.ctrlKey) { event.preventDefault(); if (event.target.closest?.('.cm-editor')) app.set({ editorSize: app.settings.editorSize + (event.deltaY < 0 ? 1 : -1) }); } }, { passive: false });
}
function resizePanel(event, side) {
  event.preventDefault();
  const s = app.settings; const x0 = event.clientX; const y0 = event.clientY;
  const key = { left: 'leftWidth', right: 'rightWidth', bottom: 'bottomHeight', preview: 'previewShare' }[side]; const row = root.querySelector('#doc-row').offsetWidth;
  const from = side === 'preview' ? root.querySelector('#preview-pane').offsetWidth : side === 'bottom' ? root.querySelector('#bottom-panel').offsetHeight : root.querySelector(`#${side}-panel`).offsetWidth;
  let now = side === 'preview' ? s.previewShare : from; root.classList.add('resizing');
  const move = (e) => {
    const d = side === 'left' ? e.clientX - x0 : side === 'right' || side === 'preview' ? x0 - e.clientX : y0 - e.clientY;
    if (side === 'preview') { now = clamp((from + d) / row * 100, 20, 80); root.style.setProperty('--preview-share', `${now}%`); return; }
    now = side === 'bottom' ? clamp(from + d, 90, 520) : clamp(from + d, side === 'left' ? LEFT_LEAST : PANEL_LEAST, Math.floor(root.clientWidth * 0.4)); root.style.setProperty({ left: '--left-width', right: '--right-width', bottom: '--bottom-height' }[side], `${now}px`);
  };
  const up = () => { removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); root.classList.remove('resizing'); if (now !== s[key]) app.set({ [key]: Math.round(now) }); };
  addEventListener('mousemove', move, true); addEventListener('mouseup', up, true);
}
/** The grid under the arrow of the table button: point at the size, press. */
function tableGrid(anchor) {
  document.querySelector('.table-grid-pop')?.remove();
  const pop = document.createElement('div');
  pop.className = 'table-grid-pop';
  pop.innerHTML = `<div class="table-grid">${Array.from({ length: 80 }, (_, i) => `<i data-r="${Math.floor(i / 10) + 1}" data-c="${(i % 10) + 1}"></i>`).join('')}</div><output>${T('표 크기', 'Size')}</output>`;
  const r = anchor.getBoundingClientRect();
  Object.assign(pop.style, { left: `${Math.min(r.left - 24, innerWidth - 240)}px`, top: `${r.bottom + 4}px` });
  document.body.append(pop);
  const close = (e) => { if (e?.type === 'pointerdown' && pop.contains(e.target)) return; pop.remove(); document.removeEventListener('pointerdown', close, true); };
  pop.addEventListener('pointerover', (e) => { const { r: rr, c } = e.target.dataset; if (!rr) return; for (const i of pop.querySelectorAll('i')) i.classList.toggle('on', Number(i.dataset.r) <= rr && Number(i.dataset.c) <= c); pop.querySelector('output').textContent = T(`${rr}줄 × ${c}칸`, `${rr} rows × ${c} columns`); });
  pop.addEventListener('click', (e) => {
    const { r: rr, c } = e.target.dataset; if (!rr) return; close();
    const rows = Array.from({ length: Number(rr) }, () => Array.from({ length: Number(c) }, () => '\u0001'));
    app.view.put(call('table_write', { rows, align: 'l'.repeat(Number(c)), lines: 'book', head: 1, float: true, caption: '\u0001', label: '' }).replace(/\n$/, '').replaceAll('\u0001', '#{}'), { block: true }); app.need('booktabs');
  });
  document.addEventListener('pointerdown', close, true);
}

// ───────────────────────── drafts: what was not saved comes back after a crash (desktop)
let draftTimer = 0;
function keepDrafts() {
  clearInterval(draftTimer);
  const m = app.settings.autosaveMinutes;
  if (m && native.desktop) draftTimer = setInterval(() => { for (const d of app.docs) if (d.draftDue && app.dirty(d)) { d.draftDue = false; drafts.keep(d, () => new TextEncoder().encode(d.view.text())).catch(() => {}); } }, m * 60000);
}
async function offerDrafts() {
  const list = await drafts.list().catch(() => []);
  if (!list.length || !app.settings.restoreSession) return;
  const r = await app.confirm({ title: T('저장하지 않은 문서', 'Documents not saved'), message: T(`지난번에 저장하지 못한 문서가 ${list.length}개 있습니다. 열까요?`, list.length === 1 ? 'A document was not saved last time. Open it?' : `${list.length} documents were not saved last time. Open them?`), detail: list.map((d) => d.name).join(', ').slice(0, 300), icon: 'recoverDocs', yes: T('열기', 'Open'), no: T('버리기', 'Discard') });
  for (const x of list) { if (r === 'yes' && x.path) { const d = await app.openPath(x.path); if (d?.kind === 'tex') d.view.replace(new TextDecoder().decode(x.bytes)); } if (r === 'yes' || r === 'no') await drafts.forget(x.key); }
  app.render();
}

/** What the server tells about projects and the people in them. */
function heard(m) {
  const p = [...app.projects.values()].find((x) => x.root === m.p); if (!p) return; const mine = m.by === app.live.id;
  if (m.t === 'here') { p.people = m.people; renderStatus(); app.panels.changed('caret'); } else if (m.t === 'cursor') { const d = app.docs.find((x) => x.project === p && x.path === m.path); if (d && d.view.shared && !d.view.shared.fresh) d.view.other(m); else if (m.at === undefined) for (const x of app.docs) if (x.project === p && x.view.other) x.view.other(m); } else if (m.t === 'files') { if (!mine) app.freshen(p); } else if (m.t === 'built') { if (!mine && !p.busy) p.fetch(m.main).then(() => app.render()).catch(() => {}); } else if (m.t === 'moved') { const d = app.docs.find((x) => x.project === p && x.path === m.path); if (d) { app.moveDoc(d, m.to); app.render(); } app.freshen(p); } else if (m.t === 'gone' || m.t === 'out') { for (const d of [...app.docs]) if (d.project === p && (m.t === 'out' || d.path === m.path)) app.drop(d); app.notice(m.t === 'out' ? T(`"${p.name}" 프로젝트를 더 볼 수 없습니다`, `You can no longer see "${p.name}"`) : T(`다른 사람이 지웠습니다: ${m.path}`, `Deleted by someone else: ${m.path}`), 'warning'); if (m.t === 'gone') app.freshen(p); app.learnProjects(); } else if (m.t === 'share') { desk('share', { root: p.root }).then((r) => { p.role = r.role; app.render(); }).catch(() => {}); }
}
/** A file has another name now. */
app.moveDoc = (d, to) => { if (d.view.shared) { app.live.docs.delete(app.live.key(d.project.root, d.path)); } Object.assign(d, { path: to, name: native.baseName(to), format: native.extOf(to), file: native.desktop ? `${slashes(d.project.root)}/${to}` : null }); if (d.kind === 'tex') { d.view.rename(to); if (d.view.shared) app.live.open(d.project.root, to, { state: () => d.view.state(), heard: (m) => d.view.heard(m) }); } };
/** Signed in (web): the connection for writing together, and the projects. */
app.connected = async () => {
  if (!app.live) { app.live = new Live({ heard, back: (again) => { if (again) { app.notice(T('서버에 다시 연결됐습니다', 'Connected to the server again'), 'success'); for (const p of app.projects.values()) app.freshen(p); } renderStatus(); }, lost: () => { app.notice(T('서버와 연결이 끊겼습니다. 다시 연결하는 중입니다', 'The connection to the server is gone; trying again'), 'warning'); renderStatus(); } }); }
  await Promise.all([app.learnProjects(), app.learnEngines()]);
};

async function main() {
  app.commands = makeCommands(app);
  app.menus = makeMenus(app);
  app.assistant = new Assistant(app);
  app.preview = makePreview(app);
  app.panels = makePanels(app);
  app.account = makeAccount(app);
  app.start = makeStart(app);
  if (app.settings.previewPlace === 'window') app.settings.previewPlace = 'beside';
  native.onWriting((path, fn) => during(T('저장하는 중', 'Saving'), native.baseName(path), fn));
  onFault(() => app.notice(T('문서 엔진이 멈췄습니다. 저장한 뒤 다시 시작해 주세요', 'The engine stopped. Save and start again'), 'error'));
  try { await start(); } catch (error) { root.textContent = `${T('문서 엔진을 시작할 수 없습니다', 'The engine cannot start')}: ${error.message}`; native.showWindow(); return; }
  try { app.samples = await (await fetch(new URL('samples/index.json', document.baseURI))).json(); } catch { app.samples = { groups: [], samples: [] }; }
  await listen();
  if (native.desktop) { serveWindows(app); app.learnEngines(); } else {
    try { app.server = await desk('me'); } catch (error) { app.server = { user: null, local: false, gone: true }; app.serverError = error; }
  }
  renderShell();
  wire();
  native.showWindow();
  if (!native.desktop) { if (app.server.gone) alertDialog({ title: T('서버에 연결할 수 없습니다', 'No connection to the server'), message: said(app.serverError), error: true }); else if (!app.server.user) await app.account.signIn(); else await app.connected(); }
  watchSystemLook(() => { if (app.settings.theme === 'system' || app.settings.followContrast) { applyTheme(themeNow(app.settings)); app.render(); } });
  native.onWindowResized(async () => { const m = await native.isMaximized(); if (m !== app.maximized) { app.maximized = m; renderMenubar(); } });
  const leave = async () => app.closeAll();
  leave.hasUnsaved = () => app.docs.some((d) => app.dirty(d));
  native.onCloseRequested(leave);
  native.onFileDrop((files, at) => app.dropped(files, at).catch((error) => app.failed(error)), (on) => root.classList.toggle('dropping', on));
  native.onOpenFiles((paths) => { for (const path of paths) app.openPath(path); });
  native.setBackendLanguage(app.settings.language);
  import('./outside.js').then(({ makeOutside }) => { app.outside = makeOutside(app); app.outside.apply(); }).catch(() => {});
  // The guide's window asks for its text to be printed: the print window is the documents' own.
  new BroadcastChannel('mylatex-print').onmessage = async ({ data }) => { native.focusWindow('main'); const { printGuide } = await import('./help.js'); printGuide(app, data.markdown, data.title, data.language, data.kind).catch((error) => app.failed(error)); };
  keepDrafts();
  const join = new URLSearchParams(location.search).get('join'); if (join && app.server?.user) await app.account.join(join);
  const files = await native.startupFiles().catch(() => []);
  for (const path of files) await app.openPath(path);
  app.ready = true;
  if (!globalThis.__mylatexQuiet && !new URLSearchParams(location.search).has('quiet')) { await offerDrafts(); app.start.askTutorial(); }
}
/** Files let go over the window: pictures go into the document, the rest is opened. */
app.dropped = async (files, at) => {
  const over = at ? document.elementFromPoint(at.x, at.y) : null; const name = (f) => f.file?.name ?? f.path; const p = app.onStart ? null : app.project;
  if (p && over?.closest?.('#left-panel') && app.settings.leftTab === 'files') { await app.panels.takeFiles(files, over.closest('[data-file]')?.dataset.file ?? ''); return; }
  const pictures = p && app.mode === 'tex' ? files.filter((f) => native.isPicture(name(f))) : [];
  if (pictures.length) { const v = app.view; const pos = at && v.cm.posAtCoords({ x: at.x, y: at.y }); if (pos !== null && pos !== undefined) v.cm.dispatch({ selection: { anchor: v.cm.state.doc.lineAt(pos).to } }); app.putPictures(await app.takePictures(pictures)); }
  const rest = files.filter((f) => !pictures.includes(f)); if (rest.length) await app.openFiles(rest);
};
export const ENTRIES = [...TEXT, ...MATH];
globalThis.__app = app;
main();
