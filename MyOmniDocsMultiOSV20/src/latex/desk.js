// The desk of the LaTeX documents: their projects (the folder a document is in), what typesets them, and what the
// commands (commands.js) need to do their work. Tabs, files and windows are the program's own (`office`).
import { call, bytesOf, ask as askEngine, start, onFault } from './engine.js';
import { ask as desk, tex as deskBytes } from './backend.js';
import { Project, isText, isSource, textOf } from './project.js';
import { mathAt } from './texeditor.js';
import { isTex } from './texlang.js';
import { T, said, getLanguage, formatBytes } from './i18n.js';
import { load, store, normalize } from './settings.js';
import { icon } from '../icons.js';
import { stem, folderOf, joined, tidyPath, FORMATS } from './files.js';
import { escapeHtml as esc, clamp } from '../ui/dom.js';
import { closeMenu } from '../ui/menu.js';
import { dialogOpen, confirmDialog, formDialog } from '../ui/dialog.js';
import { openSymbols } from '../ui/symbolwindow.js';
import { showTableGrid } from '../ui/tablegrid.js';
import * as native from './native.js';
import { makeCommands, makeMenus, usable } from './commands.js';
import { contextMenu } from './contextmenu.js';
import { makePanels } from './panels.js';
import { makePreview } from './preview.js';
import { openWindow } from './windows.js';
import { begin, end, during, far, counted, breathe } from './progress.js';
import { itemsAt } from './item.js';
import { sampleIndex } from './samples.js';
import { HEADS, THEOREMS } from './inserts.js';
import { packageInto, packagesOf, lineInto, fontsOf, fontInto, FONT_ROLES, hasHangul, mostlyHangul, setsKorean, rootOf } from './preamble.js';
import { change as changeCells } from './cells.js';
import { fileWanted, noteText, problemText } from './notes.js';

const slashes = (p) => String(p).replace(/\\/g, '/');
const absolute = (p) => /^([A-Za-z]:[\\/]|[\\/])/.test(String(p ?? ''));
const utf8 = (text) => new TextEncoder().encode(text);
const fresh = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The formula around a place; just before and just behind it is outside. */
const insideMath = (v, pos) => { const m = mathAt(v.cm.state.doc, pos); return m && pos > m.from && pos < m.to ? m : null; };
const recallKind = () => { try { return localStorage.getItem('myomnidocs.latex.formulaKind') || 'inline'; } catch { return 'inline'; } };

export function makeDesk(office) {
const panelState = office.panelState('latex', { left: 'outline', right: 'item', bottom: 'problems' });
const own = load();
const app = {
  office, panelState,
  projects: new Map(), log: [], samples: { groups: [], samples: [] }, engines: [],
  root: document.querySelector('#app'),
  /** The editor's own settings, and which panels of the program are open. */
  settings: Object.defineProperties(own, Object.fromEntries([['left', 'left'], ['right', 'right'], ['bottom', 'bottom']].flatMap(([side]) => [[`${side}Open`, { get: () => office.settings()[`${side}Open`] }], [`${side}Tab`, { get: () => panelState[side] }]]).concat([['author', { get: () => office.settings().author }]]))),
  /** The open LaTeX documents, and the shown one. */
  get docs() { return office.documents().filter((d) => d.type === 'latex').map((d) => d.editor.doc); },
  get doc() { return office.activeEditor('latex')?.doc ?? null; },
  get onStart() { return !this.doc; },
  get view() { return this.doc?.view ?? null; },
  get project() { return this.doc?.project ?? null; },
  /** What the shown text is: tex, bib or text. */
  get mode() { const d = this.doc; if (!d) return ''; return isTex(d.path) ? 'tex' : d.format === 'bib' ? 'bib' : 'text'; },
  /** The pages of the preview, when it was worked in last. */
  get pager() { return this.doc && this.preview.active ? this.preview.view : null; },
  /** The PDF there is now: { id, pages, bytes, name, page } */
  pdfNow() { const p = this.project?.pdf; return p ? { id: p.id, pages: p.pages.length, bytes: p.bytes, name: `${this.exportName()}.pdf`, page: this.preview.page() } : null; },
  docOf(p, path) { return this.docs.find((d) => d.project === p && d.path === path); },

  // ───────────────────────── commands
  act(id, anchor = null) {
    const cmd = this.commands[id]; if (!cmd || !usable(this, cmd)) return undefined;
    closeMenu(); this.anchor = anchor;
    return Promise.resolve().then(() => cmd.run()).catch((error) => this.failed(error)).finally(() => this.barState());
  },
  failed(error) {
    if (error?.cancelled || /^stopped/.test(error?.message ?? '')) { this.notice(T('멈췄습니다', 'Stopped')); return; }
    this.note('error', String(error?.message ?? error)); this.notice(said(error), 'error'); if (globalThis.__myomnidocsTrace) console.error(error);
  },
  notice(text, kind = 'info') { office.notify(kind, text); },
  note(what, detail) { this.log.push({ time: Date.now(), what, detail }); if (this.log.length > 500) this.log.splice(0, 100); },

  // ───────────────────────── settings
  set(patch) {
    const was = { ...own }; Object.assign(own, normalize({ ...own, ...patch })); store(own);
    const differs = (...keys) => keys.some((k) => was[k] !== own[k]);
    if (patch.author !== undefined) office.updateSettings({ author: patch.author });
    if (differs('editorFont', 'editorSize', 'editorLine', 'indentSize', 'lineNumbers', 'activeLine', 'wrap', 'spellcheck')) for (const d of this.docs) d.view.restyle();
    if (differs('enginePlaces')) this.learnEngines();
    if (differs('previewOn', 'previewPlace', 'previewShare')) this.preview.apply();
    this.render();
  },
  panel(side, tab) { panelState[side] = tab; office.showPanel(side); office.renderPanels(side); },
  confirm: (params) => confirmDialog(params),
  /** A few questions in a small window → the values, or null. */
  form: (title, glyph, fields, more = {}) => formDialog({ title, icon: glyph, fields, labelWidth: 170, width: 480, ...more }),

  // ───────────────────────── projects
  /** The project of a folder, read once. */
  async enter(rootPath, name = null) {
    const key = rootPath.replace(/[\\/]+$/, ''); const same = this.projects.get(slashes(key).toLowerCase()); if (same) { await same.loading; return same; }
    const p = new Project(key, name ?? native.baseName(key), {
      files: () => this.panels.filesChanged(),
      building: (x) => { if (x === this.carded && x.step) { const m = / (\d+) (\d+)$/.exec(x.step); far(m && Number(m[2]) ? Math.min(1, m[1] / m[2]) : null, stepText(x.step)); } if (x === this.project) { this.barState(); this.preview.working(); } },
      built: (x, report) => this.built(x, report),
      shown: (x) => { if (x === this.project) this.preview.show(x); },
    });
    this.projects.set(slashes(key).toLowerCase(), p);
    p.loading = p.load(undefined, (n, all) => counted(n, all, T('파일 읽기', 'Reading files')));
    try { await p.loading; } catch (error) { this.projects.delete(slashes(key).toLowerCase()); throw error; }
    return p;
  },
  /** A project without open files is let go. */
  leave(p) {
    if (!p || p.held || this.docs.some((d) => d.project === p)) return;
    for (const [k, x] of this.projects) if (x === p) this.projects.delete(k);
    p.close();
  },
  /** Reads what is new on the disk. */
  async freshen(p = this.project) {
    if (!p || p.freshening) return;
    p.freshening = true;
    try {
      await p.load((path) => Boolean(this.docOf(p, path)));
      if (!native.desktop) return;
      for (const d of this.docs) {
        // (A document that was never saved has no file another program could change.)
        if (d.project !== p || !d.file) continue;
        const f = p.files.find((x) => x.path === d.path); if (!f || f.time === d.time) continue;
        const { bytes, time } = await p.read(d.path); const text = textOf(bytes).replace(/\r\n?/g, '\n');
        d.time = time; if (text === d.view.saved) continue;
        if (!this.dirty(d)) { d.view.replace(text); d.view.markSaved(text); this.notice(T(`다른 프로그램이 바꾼 내용을 읽었습니다: ${d.name}`, `Changed by another program and read again: ${d.name}`)); } else { d.outside = text; this.notice(T(`다른 프로그램이 이 파일을 바꿨습니다. 저장할 때 다시 물어봅니다: ${d.name}`, `Another program changed this file; you will be asked when you save: ${d.name}`), 'warning'); }
      }
    } catch (error) { this.failed(error); } finally { p.freshening = false; }
  },
  /** The engine of the page and the examples, before the first document. */
  async ready() {
    await start();
    this.learning ??= (async () => { this.samples = await sampleIndex(); })().catch((error) => { this.learning = null; throw error; });
    await this.learning.catch(() => {});
    if (native.desktop && !this.engines.length) this.learnEngines();
  },
  /** The files of a template, with the title and the author put in. */
  async sampleFiles(id, language, { title = '', author = '' } = {}) {
    const s = this.samples?.samples.find((x) => x.id === id);
    if (!s) return [['main.tex', `\\documentclass[11pt,a4paper]{article}\n${language === 'ko' ? '\\usepackage[hangul]{kotex}\n' : ''}\n\\begin{document}\n\n\\end{document}\n`]];
    return Promise.all(s.files.map(async (f) => {
      const r = await fetch(new URL(`latex/${id}/${s.shared?.includes(f) ? 'all' : language}/${f}`, document.baseURI)); if (!r.ok) throw new Error(`no such file: ${f}`);
      const bytes = new Uint8Array(await r.arrayBuffer()); if (f !== s.main) return [f, bytes];
      let text = new TextDecoder().decode(bytes); const safe = (w) => call('safe', { text: w });
      if (title) text = written(text, 'title', () => safe(title));
      // Notes and numbers of affiliations stay with the author.
      if (author) text = written(text, 'author', (was) => { const m = /^[^\\$,]*?(?=\s*(?:\\(?:thanks|IEEE|inst|corref)|\$|,| and ))/.exec(was.replace(/~/g, ' ')); return m?.[0].trim() ? `${safe(author)}${was.slice(m[0].length)}` : safe(author); });
      return [f, text];
    }));
  },
  /** The names of the files of `files` [[path, bytes or text]] that are typeset. */
  mainOf(files) { const texts = files.filter(([f]) => /\.(tex|ltx)$/i.test(f)); return (texts.find(([, d]) => /\\documentclass/.test(typeof d === 'string' ? d : textOf(d))) ?? texts[0] ?? files.find(([f]) => isText(f)))?.[0] ?? ''; },
  /** A document that was never saved: its files are kept in a folder of the program → what an editor is made of. */
  async draft(files, main = this.mainOf(files), root = null) {
    const id = fresh(); const at = root ?? (native.desktop ? await native.invokeCommand('latex_drafts', { id }) : `web-${id}`);
    for (const [i, [path, data]] of files.entries()) { counted(i, files.length, native.baseName(path)); await desk('write', { root: at, path }, typeof data === 'string' ? utf8(data) : data); }
    const p = await this.enter(at, stem(main)); p.draft = true; if (main && p.main(main) !== main) p.choose({ main });
    return this.modelOf(p, main);
  },
  async modelOf(p, path, data = null) {
    const { bytes, time } = data ? { bytes: data, time: p.files.find((f) => f.path === path)?.time ?? 0 } : await p.read(path); const raw = textOf(bytes);
    return { project: p, path, text: raw.replace(/\r\n?/g, '\n'), time, crlf: /\r\n/.test(raw) };
  },
  /** A new document: an example with its title and author, or an empty one. */
  async newModel(sample = '', { language = getLanguage(), title = '', author = '' } = {}) {
    await this.ready(); begin(T('문서를 만드는 중', 'Making the document'), '');
    try { const files = await this.sampleFiles(sample, language, { title, author }); const s = this.samples.samples.find((x) => x.id === sample); return await this.draft(files, s?.main ?? 'main.tex'); } finally { end(); }
  },
  sampleName(id) { const s = this.samples.samples.find((x) => x.id === id); return s ? T(s.ko, s.en) : ''; },
  /** Asks what to begin with, and opens it in a tab. */
  async newFromTemplate(sample = '', given = null) {
    await this.ready();
    const r = given ?? await openWindow('newproject', { samples: this.samples, sample: sample || this.samples.samples[0]?.id || '', author: office.author() }); if (!r) return null;
    return this.openModel(await this.newModel(r.sample, r), r.title || this.sampleName(r.sample) || office.untitled('latex'));
  },
  /** Shows what an editor is made of in a tab of its own; the first result is typeset at once. */
  async openModel(model, name) { const d = await office.addDocument('latex', model, { name, format: native.extOf(model.path) || 'tex' }); if (own.buildOn !== 'off') this.build({ quiet: true }).catch((error) => this.failed(error)); return d; },
  /** A text of another editor as a LaTeX document. */
  async fromMarkdown(text, name, pictures = null) { await this.ready(); const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? name; const r = await this.texOf(text, { whole: true, title, pictures }); return this.openModel(await this.draft([['main.tex', r.text], ...r.files]), name); },
  /** Markdown as LaTeX; pictures inside the text (data:) or known by name become files. → { text, files: [[path, bytes]] } */
  async texOf(markdown, { whole = false, title = '', pictures = null } = {}) {
    await this.ready(); const found = []; const mark = Date.now().toString(36);
    const take = (alt, url) => { const own = pictures?.get(decoded(url)); if (!own && !url.startsWith('data:')) return `![${alt}](${url})`; const m = own ? null : /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(url); if (!own && !m) return alt; const type = own?.type ?? m[1]; const e = (type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg'); const name = `picture-${mark}-${found.length + 1}`; found.push({ name, ext: e, bytes: own?.bytes ?? native.fromBase64(m[2]) }); return `![${alt}](figures/${name}.${['png', 'jpg', 'pdf'].includes(e) ? e : 'png'})`; };
    const text = markdown.replace(/<img\b[^>]*>/gi, (tag) => { const src = /\bsrc="([^"]*)"/i.exec(tag)?.[1]; return src ? `\n\n${take(/\balt="([^"]*)"/i.exec(tag)?.[1] ?? '', src)}\n\n` : ''; }).replace(/!\[([^\]]*)\]\(\s*<?(data:[^)>\s]+|[^)>\s]+)>?(?:\s+"[^"]*")?\s*\)/g, (_, alt, url) => take(alt, url));
    const files = []; for (const f of found) { const r = await forDocument(`${f.name}.${f.ext}`, f.bytes); files.push([`figures/${r.name}`, r.bytes]); }
    return { text: call('from_markdown', { text, ...(whole ? { whole: true, title } : {}) }), files };
  },
  /** The same put in at the caret, with the packages it needs. → whether there was anything */
  async bring(markdown, pictures = null) {
    const { text, files } = await this.texOf(markdown, { pictures }); const p = this.project; const v = this.view; if (!v || !text.trim()) return false; let words = text.trim();
    for (const [path, bytes] of files) { await p.ask('write', { path }, bytes); words = words.replaceAll(`{${path}}`, `{${this.fromMain(p, path)}}`); } if (files.length) await p.load((path) => isSource(path));
    v.put(words.replace(/#\{/g, '# {'), { block: true, plain: true });
    for (const [what, name, options] of [[/\\includegraphics/, 'graphicx'], [/\\(href|url)\b/, 'hyperref'], [/\\sout\b/, 'ulem', 'normalem'], [/\{lstlisting\}/, 'listings'], [/\\(boxtimes|square|mathbb)\b/, 'amssymb'], [/\\(text|dfrac|begin\{(aligned|cases|[pbvBV]?matrix))/, 'amsmath']]) if (what.test(words)) await this.need(name, options);
    return true;
  },
  /** Rows of words as a table at the caret. */
  putTable(rows) {
    const n = Math.max(0, ...rows.map((r) => r.length)); if (!n || !this.view) return false;
    this.view.put(call('table_write', { rows: rows.map((r) => Array.from({ length: n }, (_, i) => String(r[i] ?? ''))), align: 'l'.repeat(n), lines: 'book', head: 1, float: true, caption: '', label: '', safe: true }).replace(/\n$/, '').replace(/#\{/g, '# {'), { block: true, plain: true }); this.need('booktabs'); return true;
  },
  /** A document with the files it needs, to be kept somewhere: { main, files: [[path, base64]] }; `unpack` makes it a new one again. */
  async pack(doc) {
    const p = doc.project; const main = p.main(doc.path) === doc.path; const files = [[doc.path, native.toBase64(this.bytesOfDoc(doc))]]; if (main) for (const { path } of this.companions(p, doc.path)) { const open = this.docOf(p, path); files.push([path, native.toBase64(open ? this.bytesOfDoc(open) : (await p.read(path)).bytes)]); }
    return { main: doc.path, files };
  },
  async unpack({ main, files }) { await this.ready(); return this.draft(files.map(([path, data]) => [path, native.fromBase64(data)]), main); },
  /** A copy of a document with another text. */
  async copyWith(doc, text, name) { const { main, files } = await this.pack(doc); return this.openModel(await this.unpack({ main, files: files.map(([path, data]) => [path, path === main ? native.toBase64(utf8(text)) : data]) }), name); },
  /** A LaTeX file, or an open document, in another format: "pdf", "docx", "html", "md" or "txt" → bytes. */
  async convert({ name = '', bytes = null, path = null, doc = null }, format) {
    await this.ready(); const model = doc ? { project: doc.project, path: doc.path } : await this.open(name, bytes, path); const p = model.project; if (doc) { for (const x of this.docs) if (x.project === p) this.learn(x); } else p.set(model.path, model.text, model.time);
    try {
      const main = doc ? p.main(model.path) || model.path : model.path;
      if (format === 'pdf') { const r = await p.build(this.buildOptions(), main); if (r?.pdf && p.pdf?.bytes) return p.pdf.bytes; const n = r?.notes?.find((x) => x.level === 'error'); throw new Error(n ? noteText(n).title : T('조판에서 오류가 나서 PDF를 만들지 못했습니다', 'The PDF could not be made: typesetting failed')); }
      if (format === 'txt') return utf8(call('to_text', { text: this.textOfMain(p, main) }));
      return (await this.exportedOf(p, main, this.textOfMain(p, main), format, stem(name || (doc ? this.exportName() : main)))).data;
    } finally { this.leave(p); }
  },
  /** A project packed as a ZIP file (desktop). */
  async openZip(file = null) {
    const f = file ?? (await native.chooseFiles([{ name: 'ZIP', extensions: ['zip'] }], { multiple: false }))[0]; if (!f) return null; const { name, bytes } = await native.openBytes(f);
    const at = await native.invokeCommand('latex_drafts', { id: fresh() }); await during(T('프로젝트를 여는 중', 'Opening the project'), name, () => desk('unzip', { root: at }, bytes));
    const p = await this.enter(at, stem(name)); const main = p.main(); if (!main) { this.leave(p); this.notice(T('이 파일에는 .tex 파일이 없습니다', 'There is no .tex file in it'), 'warning'); return null; }
    return this.openModel(await this.draft([], main, at), stem(name));
  },
  async openFolder(path = null) {
    const f = path ?? await native.chooseFolder(); if (!f) return null; const p = await during(T('프로젝트를 여는 중', 'Opening the project'), f, () => this.enter(f)); const main = p.main();
    if (!main) { this.leave(p); this.notice(T('이 폴더에는 .tex 파일이 없습니다', 'There is no .tex file in this folder'), 'warning'); return null; } return this.openIn(p, main);
  },
  /** A file the program read: in the project it belongs to, or a document of its own when it is of no folder. */
  async open(name, bytes, path = null) {
    await this.ready();
    if (!native.desktop || !absolute(path)) return this.draft([[name || 'main.tex', bytes]]);
    const at = slashes(path); const inside = [...this.projects.values()].find((p) => at.toLowerCase().startsWith(`${slashes(p.root).toLowerCase()}/`));
    if (inside) { const rel = at.slice(slashes(inside.root).length + 1); if (!inside.has(rel)) await inside.load((x) => Boolean(this.docOf(inside, x))); return this.modelOf(inside, rel, bytes); }
    // "% !TEX root = ../main.tex": the project begins where the main file is.
    let dir = native.dirOf(at); let rel = native.baseName(at); let main = ''; const up = rootOf(textOf(bytes));
    if (up) { const whole = tidyAbsolute(`${dir}/${up}`); const top = native.dirOf(whole); if ((await native.pathsExist([whole]))[0] && at.toLowerCase().startsWith(`${top.toLowerCase()}/`)) { rel = at.slice(top.length + 1); dir = top; main = native.baseName(whole); } }
    const p = await this.enter(dir); if (main) p.choose({ main }); return this.modelOf(p, rel, bytes);
  },

  // ───────────────────────── files
  /** Shows a file of a project, and a place in it. */
  async openIn(p, path, at = null) {
    let doc = this.docOf(p, path);
    if (doc) { if (doc !== this.doc) await office.activate(office.documents().find((d) => d.editor.doc === doc)); } else if (isText(path)) {
      p.held = true;
      try { const file = native.desktop ? `${slashes(p.root)}/${path}` : null; const d = await office.addDocument('latex', await this.modelOf(p, path), { name: native.baseName(path), path: file, format: native.extOf(path) }); if (file && !p.draft) office.remember(d); doc = d.editor.doc; } finally { p.held = false; }
    } else return this.openOther(p, path);
    if (at) doc.view.go(at);
    return doc;
  },
  /** A PDF opens in the PDF editor, a picture in the program of the computer. */
  async openOther(p, path) {
    const e = native.extOf(path); const name = native.baseName(path);
    if (e === 'pdf') { if (native.desktop) await office.openRecent(`${p.root}/${path}`); else await office.openBytes(name, native.toBase64((await p.read(path)).bytes)); } else if (e === 'eps' || e === 'ps') await office.openBytes(`${stem(name)}.pdf`, native.toBase64(await this.fromPs({ root: p.root, path }))); else if (native.desktop) await native.openExternal(`${p.root}/${path}`); else await native.saveBytes((await p.read(path)).bytes, name, e.toUpperCase(), e);
    return null;
  },
  /** A file has another name or place now. */
  moveDoc(d, to, p = d.project) {
    const main = !d.file; Object.assign(d, { project: p, path: to, file: main && p.draft ? null : native.desktop ? `${slashes(p.root)}/${to}` : null }); d.view.rename(to); d.marked = '';
    if (!d.file && p.draft && main) return;
    d.name = native.baseName(to); d.format = native.extOf(to); const entry = office.documents().find((x) => x.editor.doc === d); if (entry) Object.assign(entry, { name: d.name, format: d.format, ...(d.file ? { path: d.file } : {}) });
  },
  drop(d) { return office.close(office.documents().find((x) => x.editor.doc === d)); },

  // ───────────────────────── what a change brings about
  changed(doc, what) {
    if (what === 'edit') {
      clearTimeout(doc.late); doc.late = setTimeout(() => this.learn(doc), 220); doc.project.edited = Date.now();
      if ((own.buildOn === 'type' || !native.desktop && own.buildOn !== 'off') && isSource(doc.path)) { clearTimeout(this.typing); this.typing = setTimeout(() => { if (!dialogOpen() && this.doc === doc) this.build({ quiet: true }).catch((error) => this.failed(error)); }, native.desktop ? 1400 : 500); }
    }
    if (doc !== this.doc) return;
    if (what === 'focus') { if (doc.view.cm.hasFocus) this.preview.active = false; return; }
    clearTimeout(this.caretLate); this.caretLate = setTimeout(() => { this.panels.changed(what === 'edit' ? 'edit' : 'caret'); if (what === 'caret' && own.previewFollow) this.syncForward(true); }, what === 'edit' ? 120 : 60);
  },
  dirty: (doc) => doc.view.changedSince(),
  /** The program shows this document now. */
  shown(doc) {
    const p = doc.project; p.at = doc.path; this.preview.active = false;
    if (!p.pdf && !p.asked && native.desktop) { p.asked = true; p.fetch().catch(() => {}); }
    this.marks(p); this.preview.apply();
  },
  unsaved(p) { return this.docs.filter((d) => d.project === p && this.dirty(d)).map((d) => ({ path: d.path, text: d.crlf ? d.view.text().replace(/\n/g, '\r\n') : d.view.text() })); },
  bytesOfDoc: (d) => utf8(d.crlf ? d.view.text().replace(/\n/g, '\r\n') : d.view.text()),

  // ───────────────────────── saving
  /** Before the program writes the text at `target`: → false (not saved after all), something to write instead, or null. */
  async saving(doc, target, { format, copy = false, as = false } = {}) {
    if (!isText(`x.${format}`) || ['md', 'txt'].includes(format) && doc.format !== format) return null;
    const p = doc.project; const data = this.bytesOfDoc(doc);
    // In a browser a file of a project stays in the page; the main file is given out with what belongs to it.
    if (!native.desktop) {
      if (copy) return null; const main = p.main(doc.path); await p.write(doc.path, data); if (doc.path !== main) return { kept: { path: null, name: doc.name } };
      const more = p.files.filter((f) => !f.dir && f.path !== doc.path); if (!more.length) return null;
      return { zip: `${stem(target.name)}.zip`, data: native.toBase64((await p.ask('zip', { unsaved: this.unsaved(p) }, null)).data) };
    }
    const to = slashes(target.path);
    if (doc.file && slashes(doc.file).toLowerCase() === to.toLowerCase()) {
      if (doc.outside !== undefined && doc.outside !== null) { if (await this.confirm({ title: T('디스크에서 바뀐 파일', 'Changed on the disk'), message: T(`"${doc.name}"을(를) 다른 프로그램이 바꿨습니다. 덮어쓸까요?`, `Another program changed "${doc.name}". Write over it?`), icon: 'warning', yes: T('덮어쓰기', 'Write over it'), no: T('취소', 'Cancel') }) !== 'yes') return false; doc.outside = null; }
      doc.time = await p.write(doc.path, data); return null; // (what was there before is kept among the earlier versions)
    }
    if (copy) return null;
    void as; const dir = native.dirOf(to); const here = folderOf(doc.path); const base = `${slashes(p.root)}${here ? `/${here}` : ''}`; const list = dir.toLowerCase() === base.toLowerCase() || p.main(doc.path) !== doc.path ? [] : this.companions(p, doc.path);
    const name = native.baseName(to); const clash = [];
    for (const f of list) { f.to = here ? f.path.slice(here.length + 1) : f.path; if (f.to.toLowerCase() === name.toLowerCase()) { f.skip = true; continue; } const [there] = await native.pathsExist([`${dir}/${f.to}`]); if (!there) continue; const [a, b] = await Promise.all([p.read(f.path), deskBytes('read', { root: dir, path: f.to })]); if (a.bytes.length === b.data.length && a.bytes.every((x, i) => x === b.data[i])) f.skip = true; else clash.push(f); }
    if (clash.length) { const r = await this.confirm({ title: T('같은 이름의 파일', 'Files of the same name'), message: T(`이 폴더에 다른 내용의 파일 ${clash.length}개가 이미 있습니다. 문서의 파일로 바꿀까요?`, `The folder already has ${clash.length} other ${clash.length === 1 ? 'file' : 'files'} of the same name. Replace them with those of the document?`), detail: clash.map((f) => f.to).slice(0, 8).join(', '), icon: 'warning', yes: T('바꾸기', 'Replace'), no: T('취소', 'Cancel') }); if (r !== 'yes') return false; }
    const todo = list.filter((f) => !f.skip); if (todo.length) await during(T('함께 쓰는 파일을 저장하는 중', 'Saving the files that belong to it'), name, async () => { for (const [i, f] of todo.entries()) { counted(i, todo.length, f.to); await deskBytes('write', { root: dir, path: f.to }, (await p.read(f.path)).bytes); } });
    doc.moving = { from: p, dir, name, files: list.map((f) => [f.path, f.to]) };
    return null;
  },
  /** The files a main file needs beside it: all of a document that was never saved, else those it really takes in. */
  companions(p, main) {
    const dir = folderOf(main); const near = (path) => path !== main && (!dir || path.startsWith(`${dir}/`)); const files = p.files.filter((f) => !f.dir && near(f.path)); if (p.draft) return files.map((f) => ({ path: f.path }));
    const i = p.info(); const want = new Set([...i.files, ...i.bibs]);
    for (const f of i.files) for (const m of p.text(f).matchAll(/\\(?:includegraphics|includepdf|lstinputlisting|verbatiminput|inputminted|pgfplotstableread|input|include|documentclass|usepackage|bibliographystyle)\s*(?:\[[^\]]*\])?(?:\{[^{}]*\}(?=\{))?\{([^{}]*)\}/g)) for (const n of m[1].split(',')) { try { const t = p.say('project_target', { main, path: f, name: n.trim() }); if (t) want.add(t); } catch { /* a name put together by commands */ } }
    for (const f of files) if (/\.(sty|cls|bst|def|cfg|tikz)$/i.test(f.path) && new RegExp(`[{,/]\\s*${stem(f.path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[},.]`).test(i.files.map((x) => p.text(x)).join('\n'))) want.add(f.path);
    return files.filter((f) => want.has(f.path)).map((f) => ({ path: f.path }));
  },
  /** The text stands in a file now: perhaps in another folder than before. */
  saved(doc, path) {
    const text = doc.view.text(); doc.view.markSaved(text);
    const work = (async () => {
      const m = doc.moving; doc.moving = null; const old = doc.project;
      if (native.desktop && absolute(path) && slashes(path).toLowerCase() !== slashes(doc.file ?? '').toLowerCase()) {
        const dir = m?.dir ?? native.dirOf(slashes(path)); const p = await this.enter(dir); if (p === old) await p.load((x) => Boolean(this.docOf(p, x)));
        const was = doc.path; doc.file = slashes(path); this.moveDoc(doc, native.baseName(path), p);
        for (const d of this.docs) { const to = p !== old && d !== doc && d.project === old && m?.files.find(([f]) => f === d.path)?.[1]; if (to) this.moveDoc(d, to, p); }
        if (old.own.engine) p.choose({ engine: old.own.engine }); if (old.main(was) === was || old.draft) p.choose({ main: p.main(doc.path) === doc.path ? undefined : doc.path });
        p.at = doc.path; if (p !== old) this.leave(old);
      } else if (!native.desktop && path) doc.name = native.baseName(path);
      if (native.desktop) doc.time = await doc.project.ask('time', { path: doc.path }).then((r) => r.value, () => doc.time);
      doc.project.set(doc.path, text, doc.time);
    })();
    this.moving = work.catch((error) => this.failed(error)).then(() => { this.moving = null; this.render(); this.preview.apply(); if (this.doc === doc && own.buildOn !== 'off' && isSource(doc.path)) return this.build({ quiet: true }).catch((error) => this.failed(error)); return null; });
  },
  /** The document in another format, for Save as and the program's own exports. */
  async formatBytes(doc, format) {
    if (isText(`x.${format}`) && !['md', 'txt'].includes(format) || format === doc.format) return this.bytesOfDoc(doc);
    if (doc !== this.doc) throw new Error(T('먼저 이 문서를 여세요', 'Show the document first'));
    if (format === 'pdf') return native.desktop ? (await this.readyPdf()).bytes : this.plainPdf();
    if (format === 'txt') return utf8(call('to_text', { text: this.wholeText() }));
    if (format === 'zip') return (await this.project.ask('zip', { unsaved: this.unsaved(this.project) })).data;
    return (await this.exported(format)).data;
  },
  sampleGroups() {
    const { groups = [], samples = [] } = this.samples ?? {};
    return groups.map((g) => ({ id: g.id, icon: g.icon, name: T(g.ko, g.en), samples: samples.filter((x) => x.group === g.id).map((x) => ({ ...x, name: T(x.ko, x.en), about: T(x.about_ko ?? '', x.about_en ?? '') })) })).filter((g) => g.samples.length);
  },
  /** A path as the main file names it. */
  fromMain(p, path) { const dir = folderOf(p.main(this.doc?.path ?? '')); if (!dir) return path; if (path.startsWith(`${dir}/`)) return path.slice(dir.length + 1); return `${dir.split('/').map(() => '..').join('/')}/${path}`; },

  /** PostScript as PDF, to be shown. */
  async fromPs(v, bytes = null) { const { value, data } = await deskBytes('ps_pdf', v, bytes); if (value?.trouble) this.notice(`${T('PostScript 파일에 잘못된 곳이 있습니다', 'Something in the PostScript file is wrong')}: ${value.trouble}`, 'warning'); return data; },
  async learnEngines() { try { this.engines = await desk('engines', { places: this.places() }); } catch { this.engines = []; } },
  places() { return this.settings.enginePlaces.split(/[;\n]/).map((x) => x.trim()).filter(Boolean); },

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
    for (const d of this.docs) if (d.project === p) { const mine = list.filter((x) => x.file === d.path); const key = JSON.stringify(mine.map((x) => [x.line, x.from, x.text])); if (d.marked !== key) { d.marked = key; d.view.notes(mine); } }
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
  /** The PDF as the text is now; typesets first when there is none or the text is newer. */
  /** In a browser nothing is typeset: the PDF has the document as Word would show it. */
  async plainPdf() {
    const { data } = await this.exported('docx'); const { convertBytes } = await import('../suite/convert.js');
    return during(T('PDF로 만드는 중', 'Making the PDF'), this.exportName(), async () => native.fromBase64(await convertBytes(`${this.exportName()}.docx`, native.toBase64(data), 'pdf')));
  },
  async readyPdf() {
    const p = this.project; if (p && (!p.pdf || p.pdf.time < (p.edited ?? 0) || p.pdf.main !== p.main(this.doc.path))) { const r = await this.build({ quiet: true, card: 350 }); if (r && !r.pdf) { this.panel('bottom', 'problems'); throw new Error(T('조판에서 오류가 나서 PDF를 만들지 못했습니다', 'No PDF came out: see the problems')); } }
    const now = this.pdfNow(); if (!now) throw new Error(T('먼저 조판해 주세요 (F5)', 'Typeset the document first (F5)')); return now;
  },
  async exportTo(format) {
    const d = this.doc; const keep = async (bytes, name, label, ext) => { const path = await native.saveBytes(bytes, name, label, ext); if (path) this.notice(`${T('저장했습니다', 'Saved')}: ${native.baseName(path)} (${formatBytes(bytes.length)})`, 'success'); return path; };
    if (format === 'txt') { await keep(new TextEncoder().encode(call('to_text', { text: this.wholeText() })), `${this.exportName()}.txt`, FORMATS.txt(), 'txt'); return; }
    if (['docx', 'html', 'md'].includes(format)) { const r = await this.exported(format); await keep(r.data, `${this.exportName()}.${format}`, FORMATS[format](), format); if (r.lost.length) this.notice(`${T('찾지 못한 그림', 'Pictures that were not found')}: ${r.lost.slice(0, 3).join(', ')}${r.lost.length > 3 ? ' …' : ''}`, 'warning'); if (r.undrawn) this.notice(T(`LaTeX로 그린 그림 ${r.undrawn}개는 조판되지 않아 소스로 넣었습니다`, `${r.undrawn} drawings could not be typeset and went in as their source`), 'warning'); return; }
    if (format === 'zip') { const { data } = await during(T('ZIP으로 묶는 중', 'Packing the ZIP'), this.project.name, () => this.project.ask('zip', { unsaved: this.unsaved(this.project) })); await keep(data, `${native.desktop && !this.project.draft ? native.baseName(this.project.root) : this.exportName()}.zip`, FORMATS.zip(), 'zip'); return; }
    if (format === 'pdf' && !native.desktop) { await keep(await this.plainPdf(), `${this.exportName()}.pdf`, 'PDF', 'pdf'); return; }
    const pdf = await this.readyPdf(); const name = stem(pdf.name); const page = { id: 'page', label: T('쪽', 'Page'), icon: 'pagesPanel', type: 'number', value: pdf.page + 1, min: 1, max: pdf.pages };
    if (format === 'pdf') { await keep(pdf.bytes, `${name}.pdf`, 'PDF', 'pdf'); return; }
    if (format === 'ps') {
      const r = await this.form(T('PostScript로 저장', 'Save as PostScript'), 'printBooklet', [{ id: 'pages', label: T('쪽 (비우면 모두)', 'Pages (empty: all)'), icon: 'pagesPanel', type: 'text', value: '', placeholder: '1-3, 5' }]); if (!r) return;
      const { value, data } = await during(T('PostScript로 바꾸는 중', 'Turning into PostScript'), name, async () => askEngine('pdf_ps', { pdf: pdf.id, pages: r.pages, name })); await keep(data, `${name}.ps`, 'PostScript', 'ps');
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
  exportName() { if (this.project?.draft) return stem(office.activeName()) || stem(this.doc.name); const n = stem(native.baseName(this.project?.main(this.doc.path) || this.doc.name)); return n === 'main' && this.project ? stem(native.desktop ? native.baseName(this.project.root) : this.project.name) || n : n; },
  /** The document as a file for another program: "docx", "html" or "md" → { data, lost, undrawn }. */
  async exported(format) {
    const p = this.project; const main = p.main(this.doc.path) || this.doc.path; return this.exportedOf(p, main, this.wholeText(), format, this.exportName());
  },
  async exportedOf(p, main, text, format, title) {
    const label = FORMATS[format]();
    begin(T(`${label} 파일로 내보내는 중`, `Exporting to ${label}`), title);
    try {
      const v = { text, bibs: p.info().bibs.map((b) => p.text(b)).join('\n'), today: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) };
      const need = askEngine('export_read', v).value; const parts = []; const pictures = []; const all = need.pictures.length + (need.drawings ? 1 : 0);
      for (const [i, name] of need.pictures.entries()) {
        counted(i, all, name); await breathe();
        try { const path = p.say('project_target', { main, path: main, name }); if (!path) continue; const ext = native.extOf(path); const bytes = ext === 'eps' || ext === 'ps' ? (await deskBytes('ps_pdf', { root: p.root, path })).data : (await p.read(path)).bytes; pictures.push({ name, size: bytes.length }); parts.push(bytes); } catch { /* it is named among the lost ones */ }
      }
      let drawn = new Uint8Array();
      if (need.drawings) { counted(need.pictures.length, all, T('그림을 조판하는 중', 'Typesetting the drawings')); await breathe(); drawn = await deskBytes('typeset', {}, new TextEncoder().encode(need.drawings)).then((r) => r.data, () => drawn); }
      far(null, T('파일을 만드는 중', 'Writing the file')); await breathe(); const whole = new Uint8Array(await new Blob([...parts, drawn]).arrayBuffer());
      const r = askEngine('export_write', { ...v, format, name: title, pictures, drawn: drawn.length }, whole); return { data: r.data, ...r.value };
    } finally { end(); }
  },
  /** The main text with everything it takes in. */
  wholeText() {
    const p = this.project; for (const x of this.docs) if (x.project === p && x.view.text() !== p.text(x.path)) this.learn(x); // also what was typed just now
    return this.textOfMain(p, p.main(this.doc.path) || this.doc.path) || this.view.text();
  },
  textOfMain(p, main) {
    const seen = new Set();
    const read = (path) => { if (seen.has(path)) return ''; seen.add(path); return p.text(path).replace(/\\(?:input|include|subfile)\s*\{([^}]*)\}/g, (all, name) => { const t = p.say('project_target', { main, path, name }); return t ? read(t) : all; }); };
    return read(main);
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

  buildOptions() { const s = this.settings; return { engine: s.engine, more: { auto: s.autoPackages, offline: s.offline, shell: s.shell && native.desktop, seconds: s.buildSeconds, places: this.places() } }; },
  /** Hangul needs a package: it is put into the main file, where it can be seen and undone. */
  async korean(p, main) {
    const info = p.info(); if (!info.files.some((f) => isTex(f) && hasHangul(p.text(f))) || setsKorean({ class: info.class, packages: packagesOf(p.text(main)).map((name) => ({ name })) }) || !/\\documentclass/.test(p.text(main))) return;
    // A package or class of the project may do it itself.
    if ([...p.texts].some(([f, x]) => /\.(sty|cls)$/i.test(f) && /kotex|xeCJK|luatexko/.test(x.text))) return;
    if (await this.editFile(p, main, (t) => packageInto(t, 'kotex', mostlyHangul(p.text(main)) ? 'hangul' : ''))) { this.notice(T('한글이 있어 \\usepackage{kotex} 를 넣었습니다', 'The text has Korean: \\usepackage{kotex} was put in')); }
  },
  setMain(path) { const p = this.project; const on = p.own.main === path; p.choose({ main: on ? undefined : path }); this.notice(on ? T('주 파일을 자동으로 고릅니다', 'The main file is found automatically') : T(`이제 ${path} 를 조판합니다`, `${path} is typeset from now on`)); this.panels.render(); },
  previewSwitch() { this.preview.full(false); const s = this.settings; this.set(s.previewOn ? { previewOn: false } : { previewOn: true }); },
  previewWindow() { this.preview.full(false); const s = this.settings; this.set(s.previewOn && s.previewPlace === 'window' ? { previewPlace: 'beside' } : { previewOn: true, previewPlace: 'window' }); },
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
    const open = this.docOf(p, path);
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
    const r = await openWindow('fonts', { list, now: fontsOf(p.text(main)), words }); if (!r) return;
    for (const [role, name] of Object.entries(r.fonts)) {
      if (name && !(FONT_ROLES[role][1] === 'fontspec' && setsKorean(p.info()))) await this.need(FONT_ROLES[role][1]);
      await this.preamble((t) => fontInto(t, role, name));
    }
    if (r.words) { const ko = hasHangul(words) || setsKorean(p.info()); await this.need(ko ? 'kotex' : 'fontspec'); if (this.view === v) v.wrap(`{\\fontspec{${r.words}}${ko ? `\\hangulfontspec{${r.words}}` : ''}`, '}'); }
    if ((p.own.engine || p.engineOf(main) || this.settings.engine) === 'pdflatex') this.notice(T('pdfLaTeX은 컴퓨터의 글꼴을 쓰지 못합니다. 내장 엔진, XeLaTeX, LuaLaTeX 가운데 하나로 바꾸세요', 'pdfLaTeX cannot use the fonts of the computer. Choose the built-in engine, XeLaTeX or LuaLaTeX'), 'warning');
  },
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
  /** What the formula editor hands over: in place of the formula it was opened on, or at the caret. */
  putFormula(r) {
    const old = r.given ? this.formulaAt : null; const v = old && this.docs.some((d) => d.view === old.view) ? old.view : this.view; if (!v || v.readOnly || this.mode !== 'tex' && !old) { this.notice(T('수식을 넣을 LaTeX 문서를 먼저 여세요', 'Open a LaTeX document to put the formula in'), 'warning'); return; }
    let from; let to; const text = v.text(); if (!r.given) try { localStorage.setItem('myomnidocs.latex.formulaKind', r.kind); } catch { /* full */ }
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
  // ───────────────────────── typesetting
  async build({ quiet = false, clean = false, card = quiet ? 0 : 1200 } = {}) {
    if (this.moving && !this.settling) { this.settling = true; try { await Promise.race([this.moving, new Promise((done) => { setTimeout(done, 5000); })]); } finally { this.settling = false; } }
    const p = this.project; const d = this.doc; if (!p || !d) return null;
    // Typesetting writes no file of the project: what is not saved goes along with it.
    p.unsaved = () => this.unsaved(p);
    if (p.busy) return p.build(this.buildOptions(), d.path);
    for (const x of this.docs) if (x.project === p) this.learn(x);
    const main = p.main(d.path); if (!main) { if (!quiet) this.notice(T('조판할 .tex 파일이 없습니다', 'There is no .tex file to typeset'), 'warning'); return null; }
    if (own.autoKorean) await this.korean(p, main);
    p.quiet = quiet; if (!native.desktop) return this.sketch(p, main);
    if (clean) await p.ask('clean', { main });
    if (!card) return p.build(this.buildOptions(), d.path);
    // Asked for by hand and not done at once: the card says what is going on, and can stop it.
    begin(T('조판하는 중', 'Typesetting'), main, () => p.stop(), card); this.carded = p; far(null, T('LaTeX 실행', 'Running LaTeX'));
    try { return await p.build(this.buildOptions(), d.path); } finally { this.carded = null; end(); }
  },
  /** In a browser nothing is typeset: the page shows the document as a page of the web. */
  async sketch(p, main) { const from = performance.now(); const { data } = await this.exported('html'); p.html = new TextDecoder().decode(data); p.report = { notes: [], log: T('브라우저에서는 조판하지 않고 웹 문서로 보여 줍니다. PDF는 데스크톱 프로그램에서 만들 수 있습니다.', 'In a browser the document is shown as a web page, not typeset. The desktop program makes the PDF.'), engine: 'html', runs: 1, seconds: (performance.now() - from) / 1000, main, time: Date.now(), pdf: false }; if (p === this.project) this.preview.show(p); this.built(p, p.report); return p.report; },
  built(p, r) {
    if (!r) return; const errors = r.notes.filter((n) => n.level === 'error').length;
    this.marks(p);
    if (r.installed?.length) this.notice(T(`필요한 패키지를 설치했습니다: ${r.installed.join(', ')}`, `Packages were installed: ${r.installed.join(', ')}`), 'success');
    else if (r.cancelled) this.notice(T('조판을 멈췄습니다', 'Typesetting was stopped'));
    else if (errors) this.notice(T(`조판에서 문제 ${errors}개를 찾았습니다`, `${errors} ${errors === 1 ? 'error' : 'errors'} while typesetting`), 'error');
    else if (r.engine !== 'html') this.notice(T(`조판했습니다 (${r.seconds.toFixed(1)}초)`, `Typeset (${r.seconds.toFixed(1)} s)`), 'success');
    if (errors && !p.quiet && p === this.project) this.panel('bottom', 'problems');
    // (The PDF of a document that was never saved stays with the program.)
    if (r.pdf && own.copyPdf && native.desktop && !p.draft && !errors && p.pdf?.bytes) p.ask('write', { path: r.main.replace(/\.[^.]+$/, '.pdf') }, p.pdf.bytes).then(() => p.load((path) => isSource(path))).catch((error) => this.notice(`${T('PDF를 옆에 두지 못했습니다', 'The PDF could not be put beside the text')}: ${said(error)}`, 'warning'));
    if (p === this.project) { this.render(); this.panels.changed('edit'); }
  },

  // ───────────────────────── writing
  find(replace) { this.finding ??= { text: '', with: '', case: false, word: false, regex: false, all: false }; const v = this.view; if (v?.hasSelection()) { const t = v.selection(); if (!t.includes('\n') && t.length < 80) this.finding.text = t; } this.panel('left', 'find'); this.panels.focusFind(replace); },
  async symbols() { const v = this.view; const text = await openSymbols(); if (text) v.insert(text); },
  openLink(url) { office.openLink(url); },
  /** The formula editor, on the formula around the caret or on a new one. It stays open beside the document. */
  async formula() {
    if (this.formulaLabel) await native.emitTo(this.formulaLabel, 'dialog-close', {}).catch(() => {}); document.querySelector('.formula-dialog .dialog-close')?.click(); this.formulaLabel = null;
    const v = this.mode === 'tex' ? this.view : null; const m = v && insideMath(v, v.caret().pos);
    this.formulaAt = m ? { view: v, from: m.from, words: v.cm.state.sliceDoc(m.from, m.to) } : null;
    await openWindow('formula', { tex: m ? m.tex.trim() : v?.hasSelection() ? v.selection() : '', kind: m ? m.env || (m.block ? 'display' : 'inline') : recallKind(), given: Boolean(m), own: Boolean(v) }, { onOpen: (label) => { this.formulaLabel = label; } });
    this.formulaLabel = null; if (v && this.view === v) v.focus();
  },

  // ───────────────────────── view
  zoomed() { const v = this.preview.view; if (!v) return; own.previewZoom = v.zoom; own.previewMode = v.mode ?? ''; clearTimeout(this.zoomLate); this.zoomLate = setTimeout(() => store(own), 300); office.refresh(); this.preview.bar(); },
  zoomTo(z) { this.pager?.setZoom(z); this.barState(); },
  across(n) { this.pager?.setAcross?.(n); this.barState(); },
  hasSelection() { return Boolean(this.pager?.hasSelection?.() || this.view?.hasSelection()); },
  settingsWindow(tab = 'editor', name = '') { return openWindow('settings', { tab, name, engines: this.engines }); },
  /** The list under a button of the format bar. */
  menu(name) { office.dropMenu(this.menus.parts[name](), this.anchor ?? `tex.${name}`); },
  tableGrid() { showTableGrid(this.anchor ?? office.anchor('tex.tableGrid'), (rows, cols) => { this.view.put(call('table_write', { rows: Array.from({ length: rows }, () => Array(cols).fill('')), align: 'l'.repeat(cols), lines: 'book', head: 1, float: true, caption: '', label: '', safe: false }).replace(/\n$/, '').replace(/#\{/g, '# {'), { block: true, plain: true }); this.need('booktabs'); }); },
  pageHooks() { return { zoom: () => this.zoomed(), scroll: () => { this.panels.scrolled(); }, menu: (event) => contextMenu(this, event, true), selected: () => this.barState(), openLink: (url) => this.openLink(url), keydown: (event) => office.key(event), failed: (error) => this.failed(error), copyArea: () => this.copyArea(), chosen: () => this.notice(T('Ctrl+C 를 누르면 그림으로 복사합니다. 테두리를 끌면 크기가 바뀝니다', 'Ctrl+C copies it as a picture. Drag its edges to change it')) }; },
  /** What an editor of this desk tells and asks. */
  textHooks(doc) {
    return {
      menu: (event) => contextMenu(this, event), settings: () => own,
      complete: (before) => { const p = doc().project; p.at = doc().path; if (!isTex(doc().path)) return null; return p.say('project_complete', { main: p.main(doc().path), path: doc().path, before }); },
      hover: (text, pos) => this.hover(doc(), text, pos), needs: (name) => { if (name && own.snippetsPackages) this.need(name); },
    };
  },
  /** Files let go over the document: pictures go into the text, others into the tree when they fall there. → those left */
  async dropped(files, at) {
    const over = at ? document.elementFromPoint(at.x, at.y) : null; const name = (f) => f.file?.name ?? f.path;
    if (over?.closest?.('#left-panel') && panelState.left === 'files') { await this.panels.takeFiles(files, over.closest('[data-file]')?.dataset.file ?? ''); return []; }
    const pictures = this.mode === 'tex' ? files.filter((f) => native.isPicture(name(f)) && native.extOf(name(f)) !== 'pdf') : [];
    if (pictures.length) { const v = this.view; const pos = at && v.cm.posAtCoords({ x: at.x, y: at.y }); if (pos !== null && pos !== undefined) v.cm.dispatch({ selection: { anchor: v.cm.state.doc.lineAt(pos).to } }); this.putPictures(await this.takePictures(pictures)); }
    return files.filter((f) => !pictures.includes(f));
  },
  /** The pages for the print window: those of the typeset PDF, or a text as it is. */
  async printPlan() {
    if (!['tex', 'bib'].includes(this.mode) || !native.desktop) return this.webPlan();
    const pdf = await this.readyPdf(); const p = this.project.pdf; const [w, h] = p.pages[0]; const out = [];
    for (const [i, [pw, ph]] of p.pages.entries()) { counted(i, p.pages.length); out.push(`<section class="sheet"><img alt="" src="data:image/png;base64,${native.toBase64(bytesOf('pdf_page', { pdf: pdf.id, page: i, scale: 200 / 72 }))}" style="${pw / ph > w / h ? 'width:100%' : 'height:100%'}"></section>`); if (i % 4 === 3) await breathe(); }
    return { width: w, height: h, pages: out.length, html: `<!DOCTYPE html><html lang="${getLanguage()}"><head><meta charset="utf-8"><title>${esc(pdf.name)}</title><style>@page{size:${w}pt ${h}pt;margin:0}html,body{margin:0;padding:0;background:#fff}.sheet{box-sizing:border-box;width:${w}pt;height:${h - 0.3}pt;display:grid;place-items:center;overflow:hidden;break-after:page}.sheet:last-child{break-after:auto}</style></head><body>${out.join('')}</body></html>` };
  },
  async webPlan() {
    const html = this.mode === 'tex' ? new TextDecoder().decode((await this.exported('html')).data) : `<!DOCTYPE html><html lang="${getLanguage()}"><head><meta charset="utf-8"><title>${esc(this.doc.name)}</title><style>pre{font:10pt/1.45 Consolas,"D2Coding",monospace;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><pre>${esc(this.view.text())}</pre></body></html>`;
    return { width: 595.28, height: 841.89, pages: 1, html: html.replace('</head>', '<style>@page{size:210mm 297mm;margin:18mm 20mm}body{max-width:none!important}</style></head>') };
  },
  render() { office.refresh(); if (this.doc) this.panels.render(); },
  barState() { if (this.doc) office.refresh(); },
};
  app.commands = makeCommands(app); app.menus = makeMenus(app); app.preview = makePreview(app); app.panels = makePanels(app);
  onFault(() => app.notice(T('문서 엔진이 멈췄습니다. 저장한 뒤 다시 시작해 주세요', 'The engine stopped. Save and start again'), 'error'));
  if (native.desktop) addEventListener('focus', () => { for (const p of app.projects.values()) app.freshen(p); });
  return app;
}

/** What the engine says while it works. */
export function stepText(step) {
  const [what, name = '', done, all] = String(step).split(' '); const share = Number(all) > 0 ? ` ${Math.round(Number(done) / Number(all) * 100)}%` : '';
  return { package: T(`패키지 ${name} 설치 중`, `Installing ${name}`), download: name === 'catalogue' ? T(`패키지 목록 받는 중${share}`, `Fetching the catalogue${share}`) : T(`${name} 받는 중${share}`, `Fetching ${name}${share}`), try: T(`${name} 시험 중`, `Trying ${name}`), picture: T(`그림 바꾸는 중: ${step.slice(8)}`, `Picture: ${step.slice(8)}`), bibtex: T('문헌 정리 중', 'Sources'), index: T('찾아보기 만드는 중', 'Index'), run: T('조판하는 중', 'Typesetting') }[what] ?? T('조판하는 중', 'Typesetting');
}
/** Words copied from a sheet (tabs) or kept with commas, as rows. */
const cellsOf = (t) => { const sep = t.includes('\t') ? '\t' : t.includes('|') ? '|' : ','; return t.trim().split('\n').map((l) => l.replace(/^\s*\|(.*)\|\s*$/, '$1').split(sep).map((c) => c.trim())).filter((r) => !r.every((c) => /^:?-+:?$/.test(c))); };
/** "1-3, 5" as page numbers from 0. */
const pick = (s, n) => s.split(/[,;]/).flatMap((p) => { const [a, b] = p.split('-').map((x) => Number(x)); if (!a) return []; const to = Math.min(n, b || a); return Array.from({ length: Math.max(0, to - a + 1) }, (_, i) => a - 1 + i); });
const applied = (t, list) => [...list].sort((a, b) => b.from - a.from).reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), t);
/** The part of a text that is another one, as a change. */
function smaller(at, old, now) { let a = 0; const most = Math.min(old.length, now.length); while (a < most && old[a] === now[a]) a += 1; let b = 0; while (b < most - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b += 1; return a === old.length && a === now.length ? [] : [{ from: at + a, to: at + old.length - b, insert: now.slice(a, now.length - b) }]; }
/** What stands in the braces of the first \\name of a text is put anew; braces in it are counted. */
function written(text, name, how) {
  const m = new RegExp(`\\\\${name}(?:\\[[^\\]]*\\])?\\{`).exec(text); if (!m) return text;
  const from = m.index + m[0].length; let z = from; for (let deep = 1; z < text.length; z += 1) { const c = text[z]; if (c === '\\') z += 1; else if (c === '{') deep += 1; else if (c === '}') { deep -= 1; if (!deep) break; } }
  return text.slice(0, from) + how(text.slice(from, z)) + text.slice(z);
}
const decoded = (url) => { try { return decodeURIComponent(url); } catch { return url; } };
/** "C:/a/b/../c" without the steps up. */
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
