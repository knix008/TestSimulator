// The main window: the open documents and their tabs, files in and out, the bars, and what the commands
// (commands.js) need to do their work. Panels, start page and tools have files of their own.
import { Assistant } from './ai/assistant.js';
import { serveWindows } from './windowhost.js';
import { ask, call, bytesOf, start, setup, onFault } from './engine.js';
import { HwpView } from './hwpview.js';
import { PdfView } from './pdfview.js';
import { MarkdownView } from './markdownview.js';
import { T, said, setLanguage, getLanguage, formatBytes } from './i18n.js';
import { loadSettings, storeSettings, normalizeSettings, loadRecent, storeRecent, SAVE_FORMATS } from './domain/settings.js';
import { applyFont, applyTheme, themeNow, watchSystemLook, nextThemeId } from './themes.js';
import { applyUiZoom, uiZoom } from './uizoom.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { fileIcon, stem, FORMATS } from './files.js';
import { escapeHtml, clamp, keyLabel } from './ui/dom.js';
import { showMenu, closeMenu, menuKey, menusInWindow } from './ui/menu.js';
import { dialogOpen } from './ui/dialog.js';
import { closeThemePicker, showThemePicker } from './ui/themepicker.js';
import { play } from './ui/transition.js';
import { selectButton, setSelectValue } from './ui/selects.js';
import * as native from './platform/native.js';
import { readClipboard, fromEvent } from './editor/clipboard.js';
import { makeCommands, makeMenus, usable, keyOf } from './commands.js';
import { makeDialogs } from './dialogs.js';
import { contextMenu } from './contextmenu.js';
import { makePanels } from './panels.js';
import { makeRuler } from './ruler.js';
import { makeStart } from './startpage.js';
import { openWindow } from './windows.js';
import { apart, begin, during, end, mountProgress, progressNow } from './progress.js';
import * as drafts from './drafts.js';
import * as L from './lists.js';

const VERSION = globalThis.__MYHANGULDOCS_BUILD__?.version ?? '1.0.0';
const root = document.querySelector('#app');
const store = globalThis.localStorage;
const esc = escapeHtml;
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
let count = 0;

const app = {
  version: VERSION,
  settings: loadSettings(store),
  recent: loadRecent(store),
  docs: [], doc: null, onStart: true, focused: false, maximized: false,
  lastColor: '#ff0000', lastMark: '#ffff00', macros: [], log: [], samples: null, systemFonts: [],
  /** The view of a document of pages, or null. */
  get view() { return this.doc?.kind === 'hwp' ? this.doc.view : null; },
  /** What zooms: the pages of a document or of a PDF file. */
  get pager() { return this.doc && this.doc.kind !== 'md' ? this.doc.view : null; },
  root,

  // ───────────────────────── commands
  run(method, args = {}, options = {}) {
    const v = this.view;
    if (!v) return null;
    const r = v.run(method, args, options);
    if (r !== null && !options.quiet) this.note(method, args);
    return r;
  },
  act(id, anchor = null) {
    const cmd = this.commands[id];
    if (!cmd || !usable(this, cmd)) return false;
    closeMenu();
    this.anchor = anchor;
    try { const r = cmd.run(); r?.catch?.((error) => this.failed(error)); } catch (error) { this.failed(error); }
    this.barState();
    if (anchor && this.view && !dialogOpen() && !anchor.closest?.('.side-panel')) this.view.focus();
    return true;
  },
  failed(error) { if (error?.cancelled) { this.notice(T('취소했습니다', 'Cancelled')); return; } this.note('error', String(error?.message ?? error)); this.notice(said(error), 'error'); if (globalThis.__app?.trace) console.error(error); },
  /** A line in the status bar for a while. */
  notice(text, kind = 'info') {
    this.message = { text, kind };
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => { this.message = null; renderStatus(); }, kind === 'error' ? 9000 : 5000);
    renderStatus();
  },
  note(what, detail) {
    const last = this.log[this.log.length - 1];
    if (last && last.what === what && ['insert_text', 'compose', 'backspace', 'delete'].includes(what)) { last.n += 1; last.time = Date.now(); } else this.log.push({ time: Date.now(), what, detail, n: 1 });
    if (this.log.length > 500) this.log.splice(0, 100);
    this.panels?.logged();
  },

  // ───────────────────────── settings
  set(patch) {
    const was = this.settings;
    this.settings = normalizeSettings({ ...was, ...patch });
    storeSettings(store, this.settings);
    const s = this.settings;
    const differs = (...keys) => keys.some((k) => JSON.stringify(was[k]) !== JSON.stringify(s[k]));
    if (differs('language')) { setLanguage(s.language); native.setBackendLanguage(s.language); }
    if (differs('theme', 'customTheme', 'followContrast')) applyTheme(themeNow(s));
    if (differs('fontFamily', 'fontSize', 'fontWeight', 'fontStyle')) applyFont(s);
    if (differs('uiZoom')) (window.top.__myhanguldocsFrame ? window.top.__myhanguldocsFrame(s.uiZoom / 100) : applyUiZoom(s.uiZoom, true));
    if (differs('author')) setup(s.author);
    if (differs('autosaveMinutes')) keepDrafts();
    if (differs('openIn')) native.setOpenIn(s.openIn === 'window');
    if (differs('mcpOn')) this.outside?.apply();
    if (differs('language', 'theme', 'customTheme', 'fontFamily', 'fontSize', 'uiZoom')) renderShell(); else this.render();
    if (this.onStart) this.start.refresh(patch);
  },
  panel(side, tab) {
    const keys = { left: ['leftOpen', 'leftTab'], right: ['rightOpen', 'rightTab'], bottom: ['bottomOpen', 'bottomTab'] }[side];
    this.set({ [keys[0]]: true, [keys[1]]: tab });
  },

  // ───────────────────────── documents
  add(doc) {
    count += 1;
    doc.id = count;
    doc.el = document.createElement('div');
    doc.el.className = `doc doc-${doc.kind}`;
    root.querySelector('#doc-host').append(doc.el);
    this.docs.push(doc);
    return doc;
  },
  addHwp(engine, name, more = {}) {
    const doc = this.add({ kind: 'hwp', engine, name, format: 'hwp', ...more });
    doc.view = new HwpView(doc.el, engine, {
      changed: (what) => this.changed(doc, what),
      failed: (error) => this.failed(error),
      menu: (event) => contextMenu(this, event),
      keydown: (event) => keydown(event),
      typed: (text) => this.run('insert_text', { text }),
      clipboard: (kind, data) => this.clipboard(kind, data),
      openLink: (url) => this.openLink(url),
      editObject: () => this.editObject(),
      header: (foot) => { this.run('header', { foot, apply: 0 }); return true; },
      selected: () => { const a = doc.view.state?.cells; if (a) { this.blockAt = [a[0], a[2]]; this.blockTo = [a[1], a[3]]; } this.selected(); },
      painted: () => {},
      zoom: () => this.zoomed(),
      scroll: () => { this.ruler.draw(); this.panels.scrolled(); renderStatus(); },
    });
    doc.view.across = this.settings.across;
    doc.view.el.dataset.doc = doc.id;
    if (this.settings.track) doc.view.call('track', { on: true });
    this.wishFonts(doc);
    return doc;
  },
  addPdf(engine, sizes, name, more = {}) {
    const doc = this.add({ kind: 'pdf', engine, name, format: 'pdf', ...more });
    doc.view = new PdfView(doc.el, engine, sizes, { zoom: () => this.zoomed(), scroll: () => { this.panels.scrolled(); renderStatus(); }, menu: (event) => contextMenu(this, event), selected: () => this.barState(), openLink: (url) => this.openLink(url), keydown: (event) => keydown(event), failed: (error) => this.failed(error), copyArea: () => this.copyArea(), chosen: () => this.notice(T('Ctrl+C 를 누르면 그림으로 복사합니다. 테두리를 끌면 크기가 바뀝니다', 'Ctrl+C copies it as a picture. Drag its edges to change it')) });
    return doc;
  },
  addMarkdown(text, name, more = {}) {
    const doc = this.add({ kind: 'md', name, format: 'md', ...more });
    doc.view = new MarkdownView(doc.el, { text, path: more.path ?? null }, { changed: (what) => this.changed(doc, what), keydown: (event) => keydown(event), menu: (event) => contextMenu(this, event), openLink: (url) => this.openLink(url), failed: (error) => this.failed(error) }, this);
    return doc;
  },
  /** Fonts a document asks for and the computer has: they come in after it is already shown. */
  async wishFonts(doc) {
    const names = call('font_wishes', { doc: doc.engine });
    this.fontsTried ??= new Set();
    let got = 0;
    for (const name of names) {
      if (this.fontsTried.has(name)) continue;
      this.fontsTried.add(name);
      if (this.systemFonts.length && !this.systemFonts.some((f) => f.toLowerCase() === name.toLowerCase())) continue;
      const bytes = native.desktop ? await native.fontBytes(name) : null;
      if (bytes) { try { got += call('add_font', {}, bytes); } catch { /* a font that cannot be read */ } }
    }
    if (got) for (const d of this.docs) if (d.kind === 'hwp') d.view.redraw();
  },
  changed(doc, what) {
    if (doc !== this.doc) return;
    if (what === 'edit') { doc.draftDue = true; doc.saidStats = null; }
    this.barState();
    this.ruler.draw();
    this.panels.changed(what);
    renderStatus();
    markTab(doc);
    messageBar();
  },
  selected() { this.barState(); },
  dirty(doc) { return doc.kind === 'pdf' ? false : Boolean(doc.touched || doc.view.changedSince()); },
  show(doc) {
    const was = this.onStart;
    this.doc = doc; this.onStart = !doc;
    for (const d of this.docs) d.el.hidden = d !== doc;
    if (doc?.kind === 'hwp') { call('use', { doc: doc.engine }); doc.unseen = !doc.view.state; doc.view.state ??= call('state', { doc: doc.engine }); }
    if (was !== this.onStart && root.querySelector('#main-view').childElementCount) this.turn(was); else this.render();
    if (doc) {
      const v = doc.view;
      if (doc.unseen) { doc.unseen = false; v.mode = this.settings.zoomMode || null; v.zoom = this.settings.zoom; v.refresh(false); }
      if (doc.kind === 'md') v.shown();
      v.arrange?.(); v.update?.(); v.overlay?.();
      this.render();
      requestAnimationFrame(() => v.focus());
    }
  },
  /** From the start page to the editor and back, with the chosen screen change. */
  async turn(toEditor) {
    const s = this.settings;
    const page = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
    root.classList.toggle('on-start', !toEditor);
    page.hidden = false; main.hidden = false;
    if (!toEditor) this.start.render();
    this.render();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || s.transition === 'none' || globalThis.__myhanguldocsStill;
    if (!still) await play(root.querySelector('#workspace'), toEditor ? page : main, toEditor ? main : page, { kind: s.transition, duration: s.transitionMs, back: !toEditor && s.transitionBack, ease: s.transitionEase, depth: s.transitionDepth }).catch(() => {});
    page.hidden = !this.onStart; main.hidden = this.onStart;
    if (this.onStart) this.start.shown(); else this.start.hidden();
    if (this.pager) { this.pager.arrange(); this.pager.update(); this.pager.overlay?.(); this.ruler.draw(); }
  },
  home() { if (!this.onStart) { this.back = this.doc; this.show(null); } else if (this.docs.length) this.show(this.docs.includes(this.back) ? this.back : this.docs[this.docs.length - 1]); },

  newDoc() {
    const { doc } = call('new', { name: '' });
    const s = this.settings;
    const d = this.addHwp(doc, T('새 문서', 'Untitled') + (this.docs.length ? ` ${this.docs.length + 1}` : ''), { fresh: true });
    if (s.paper !== 'A4') call('page_setup', { doc, paper: s.paper });
    if (s.docFont && (s.docFont !== '함초롬바탕' || s.docFontSize !== 10)) call('set_style', { doc, id: 0, char: { font: s.docFont, size: s.docFontSize } });
    call('saved', { doc });
    this.show(d);
    return d;
  },
  newMarkdown(text = '', name = T('새 Markdown', 'Untitled') + '.md') { const d = this.addMarkdown(text, name, { fresh: true }); this.show(d); return d; },
  sampleList() { this.samples ??= call('samples'); return this.samples; },
  sampleGroups() {
    const { groups, samples } = this.sampleList();
    const icons = ['wordFile', 'docChart', 'bookFile', 'template', 'home', 'samples', 'sparkles', 'group'];
    return groups.map((g, i) => ({ id: g.id, name: T(g.ko, g.en), icon: icons[i % icons.length], samples: samples.filter((x) => x.group === g.id).map((x) => ({ n: x.n, file: x.file, name: T(x.ko, x.en) })) })).filter((g) => g.samples.length);
  },
  async openSample(n) {
    const x = this.sampleList().samples[n];
    const { doc } = call('sample', { n, name: x.file });
    call('saved', { doc });
    const d = this.addHwp(doc, T(x.ko, x.en), { fresh: true, sample: n });
    this.show(d);
    return d;
  },
  async open() {
    const files = await native.chooseFiles([{ name: T('문서', 'Documents'), extensions: native.OPEN_EXTENSIONS }, { name: 'HWP', extensions: ['hwp', 'hwpx', 'hwt', 'hml'] }, { name: 'PDF', extensions: ['pdf'] }, { name: 'Markdown', extensions: ['md', 'markdown'] }, { name: T('모든 파일', 'All files'), extensions: ['*'] }]);
    for (const f of files) await this.openFile(f);
  },
  openPath(path) { return this.openFile({ path }).catch((error) => this.failed(error)); },
  /** Opens { path } or { file }; what the file is decides the editor. */
  async openFile(file, { password = '', as = '' } = {}) {
    const same = native.desktop && file.path && this.docs.find((d) => d.path?.toLowerCase() === file.path.toLowerCase());
    if (same && !as) { this.show(same); return same; }
    let got;
    const name = file.file?.name ?? native.baseName(file.path ?? '');
    begin(T('문서를 여는 중', 'Opening'), name);
    try { got = await native.openBytes(file); } catch (error) { end(); this.forget(file.path); this.failed(new Error(`${T('열 수 없습니다', 'Cannot open')}: ${native.baseName(file.path)} — ${said(error)}`)); return null; }
    try { return await this.openBytes(got, { password, as }); } finally { end(); }
  },
  openBytes(got, options) { return during(T('문서를 여는 중', 'Opening'), got.name, 'open', () => this.readBytes(got, options)); },
  async readBytes(got, { password = '', as = '' } = {}) {
    const { name, bytes } = got;
    const more = { path: got.web ? null : got.path, handle: got.handle ?? null, format: native.extOf(name) };
    let d;
    for (;;) {
      try {
        if (['md', 'markdown'].includes(native.extOf(name)) && as !== 'hwp') d = this.addMarkdown(textOf(bytes), name, more);
        else {
          const { value } = ask('open', { name, password, edit: as === 'hwp' }, bytes);
          d = value.pdf ? this.addPdf(value.pdf, value.pages, name, { ...more, bytes, password }) : this.addHwp(value.doc, name, { ...more, password: password || undefined });
        }
        break;
      } catch (error) {
        const m = String(error.message);
        if (!/^(wrong )?password$|locked with a password/.test(m)) { this.failed(error); return null; }
        // No card over the question.
        let was = 0; while (progressNow()) { end(); was += 1; }
        const r = await openWindow('password', { name, wrong: /wrong/.test(m) });
        for (; was > 0; was -= 1) begin(T('문서를 여는 중', 'Opening'), name);
        if (!r?.password) return null;
        password = r.password;
      }
    }
    // The blank document made at the start makes room for the first one opened.
    const blank = this.docs.find((x) => x !== d && x.fresh && x.kind === 'hwp' && x.sample === undefined && !this.dirty(x));
    if (blank && this.docs.length === 2) this.drop(blank);
    if (!got.web && got.path) this.remember(got.path);
    this.show(d);
    this.note('open', name);
    return d;
  },
  remember(path) { this.recent = [{ path, time: Date.now() }, ...this.recent.filter((r) => r.path !== path)].slice(0, 30); storeRecent(store, this.recent); },
  forget(path) { this.recent = this.recent.filter((r) => r.path !== path); storeRecent(store, this.recent); if (this.onStart) this.start.render(); },
  clearRecent() { this.recent = []; storeRecent(store, []); if (this.onStart) this.start.render(); },

  // ───────────────────────── saving
  /** The bytes of a document in a format. */
  async bytesFor(doc, format, more = {}) {
    if (doc.kind === 'hwp') return bytesOf('save', { doc: doc.engine, format, password: doc.password ?? '', ...more });
    if (doc.kind === 'pdf') return format === 'pdf' ? doc.bytes : (await apart(format === 'md' ? T('Markdown으로 바꾸는 중', 'Turning into Markdown') : T('다른 형식으로 바꾸는 중', 'Converting'), doc.name, 'convert', { name: 'x.pdf', format, password: doc.password ?? '' }, doc.bytes)).data;
    const bytes = new TextEncoder().encode(await doc.view.text());
    return format === 'md' ? bytes : bytesOf('convert', { name: 'x.md', format }, bytes);
  },
  /** The same under the card that says how far it is; a PDF file has the card of the engine beside the page. */
  made(doc, format, title, more) { return doc.kind === 'pdf' ? this.bytesFor(doc, format, more) : during(title, doc.name, 'save', () => this.bytesFor(doc, format, more)); },
  async save(doc = this.doc) {
    if (!SAVE_FORMATS.includes(doc.format) || (!doc.path && !doc.handle)) return this.saveAs(doc);
    return this.write(doc, { path: doc.path, handle: doc.handle, name: doc.name }, doc.format);
  },
  async saveAs(doc = this.doc, format = null) {
    const own = doc.kind === 'md' ? 'md' : doc.kind === 'pdf' ? 'pdf' : null;
    const f = format ?? own ?? (SAVE_FORMATS.includes(doc.format) ? doc.format : this.settings.saveFormat);
    const name = `${stem(doc.name)}.${f}`;
    if (!native.desktop) return this.write(doc, { name }, f);
    const formats = [f, ...SAVE_FORMATS.filter((x) => x !== f)];
    const path = await native.chooseSavePath(doc.path ? `${native.dirOf(doc.path)}/${name}` : name, own === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }] : formats.map((x) => ({ name: FORMATS[x](), extensions: [x] })));
    if (!path) return false;
    const e = native.extOf(path);
    return this.write(doc, { path, name: native.baseName(path) }, SAVE_FORMATS.includes(e) || e === 'pdf' ? e : f);
  },
  async write(doc, target, format) {
    try {
      const bytes = doc.kind === 'md' && format === 'md' ? await doc.view.file(target) : await this.made(doc, format, T('저장하는 중', 'Saving'));
      if (!bytes) return false;
      const r = await native.writeBytes(target, bytes, format);
      if (!r) return false;
      Object.assign(doc, { path: native.desktop ? r.path : null, handle: r.handle ?? null, name: r.name, format, touched: false, fresh: false, sample: undefined });
      doc.view.saved?.();
      drafts.remove(doc);
      if (native.desktop) this.remember(r.path);
      this.render();
      this.notice(`${T('저장했습니다', 'Saved')}: ${r.name} (${formatBytes(bytes.length)})`, 'success');
      this.note('save', r.path);
      return true;
    } catch (error) { this.failed(error); return false; }
  },
  async saveAll() { for (const d of this.docs) if (this.dirty(d)) { this.show(d); if (!await this.save(d)) return; } },
  /** A copy in another format; the document stays what it is. */
  async exportTo(format, doc = this.doc) {
    try {
      const bytes = await this.made(doc, format, T('변환하는 중', 'Converting'), { copy: true });
      const path = await native.saveBytes(bytes, `${stem(doc.name)}.${format}`, FORMATS[format](), format);
      if (path) this.notice(`${T('변환했습니다', 'Converted')}: ${native.baseName(path)} (${formatBytes(bytes.length)})`, 'success');
    } catch (error) { this.failed(error); }
  },
  /** The part of a PDF page that is chosen, as a picture on the clipboard. */
  async copyArea() {
    try {
      const c = await this.doc.view.crop();
      if (native.desktop) await native.clipboardWriteImage(c.width, c.height, native.toBase64(new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer)));
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise((done) => { c.toBlob(done, 'image/png'); }) })]);
      this.notice(T(`그림으로 복사했습니다 (${c.width} × ${c.height})`, `Copied as a picture (${c.width} × ${c.height})`), 'success');
    } catch (error) { this.failed(error); }
  },
  async saveArea() {
    const d = this.doc; const c = await d.view.crop();
    const bytes = new Uint8Array(await (await new Promise((done) => { c.toBlob(done, 'image/png'); })).arrayBuffer());
    const path = await native.saveBytes(bytes, `${stem(d.name)}-${d.view.area.page + 1}.png`, T('그림', 'Picture'), 'png');
    if (path) this.notice(`${T('저장했습니다', 'Saved')}: ${native.baseName(path)}`, 'success');
  },
  async exportPages() {
    const d = this.doc;
    const pages = d.kind === 'pdf' ? d.view.sizes.length : d.kind === 'hwp' ? d.view.state.pages : 0;
    if (!pages) { this.notice(T('Markdown은 먼저 문서로 바꾸세요', 'Turn the Markdown into a document first'), 'warning'); return; }
    const r = await this.dialogs.ask(T('쪽을 그림으로 저장', 'Pages as pictures'), 'exportImage', [{ id: 'pages', label: T('쪽 (비우면 현재 쪽)', 'Pages (empty: this one)'), icon: 'pagesPanel', type: 'text', value: '' }, { id: 'dpi', label: T('해상도', 'Resolution'), icon: 'quality', type: 'select', value: 150, options: [96, 150, 200, 300, 600].map((n) => [n, `${n} dpi`]) }], { width: 420 });
    if (!r) return;
    const list = r.v.pages ? pick(r.v.pages, pages) : [d.view.current ?? 0];
    for (const page of list) {
      const args = { page, scale: Number(r.v.dpi) / 72 };
      const bytes = d.kind === 'pdf' ? bytesOf('pdf_page', { pdf: d.engine, ...args }) : bytesOf('page_png', { doc: d.engine, ...args });
      const path = await native.saveBytes(bytes, `${stem(d.name)}-${page + 1}.png`, 'PNG', 'png');
      if (!path) return;
    }
    this.notice(T(`그림 ${list.length}개를 저장했습니다`, `${list.length} pictures saved`), 'success');
  },
  convertMany() { return openWindow('convert', {}); },
  /** A PDF file or Markdown as a document that can be edited. */
  async toDocument() {
    const d = this.doc;
    try {
      const bytes = d.kind === 'pdf' ? await this.bytesFor(d, 'hwp') : new TextEncoder().encode(await d.view.text());
      await during(T('문서를 여는 중', 'Opening'), d.name, 'open', () => {
        const { doc } = call('open', { name: d.kind === 'pdf' ? 'x.hwp' : 'x.md' }, bytes);
        this.show(this.addHwp(doc, `${stem(d.name)}.hwp`, { touched: true }));
      });
    } catch (error) { this.failed(error); }
  },
  async toMarkdown() {
    const d = this.doc;
    try { this.show(this.addMarkdown(new TextDecoder().decode(await this.made(d, 'md', T('Markdown으로 바꾸는 중', 'Turning into Markdown'), { copy: true })), `${stem(d.name)}.md`, { touched: true })); } catch (error) { this.failed(error); }
  },
  mergeInto(rows) {
    if (!rows.length) { this.notice(T('자료가 없습니다', 'There is no data'), 'warning'); return; }
    try { const { doc } = call('mail_merge', { doc: this.doc.engine, rows, name: '' }); this.show(this.addHwp(doc, `${stem(this.doc.name)} (${T('메일 머지', 'merged')})`, { touched: true })); } catch (error) { this.failed(error); }
  },

  // ───────────────────────── closing
  async close(doc = this.doc) {
    if (this.dirty(doc)) {
      this.show(doc);
      const r = await this.dialogs.confirm({ title: T('저장하지 않은 내용', 'Not saved'), message: T(`"${doc.name}"의 바뀐 내용을 저장할까요?`, `Save the changes in "${doc.name}"?`), detail: T('저장하지 않으면 바뀐 내용이 없어집니다.', 'Without saving they are lost.'), icon: 'save', yes: T('저장', 'Save'), no: T('저장 안 함', "Don't save"), extra: { label: T('취소', 'Cancel'), icon: 'close' } });
      if (r === 'yes') { if (!await this.save(doc)) return false; } else if (r !== 'no') return false;
    }
    this.drop(doc);
    return true;
  },
  drop(doc) {
    const i = this.docs.indexOf(doc);
    if (i < 0) return;
    this.docs.splice(i, 1);
    drafts.remove(doc);
    doc.view.destroy();
    doc.el.remove();
    if (doc.engine) call('close', { doc: doc.engine });
    if (this.doc === doc) this.show(this.docs[Math.min(i, this.docs.length - 1)] ?? null); else this.render();
  },
  async closeAll() { for (const d of [...this.docs]) if (!await this.close(d)) return false; return true; },
  async closeOthers() { const keep = this.doc; for (const d of [...this.docs]) if (d !== keep && !await this.close(d)) return; this.show(keep); },
  async exit() { if (await this.closeAll()) native.quitApp(); },
  reveal() { return native.openExternal(native.dirOf(this.doc.path)); },

  // ───────────────────────── editing
  hasSelection() { const d = this.doc; if (!d) return false; if (d.kind !== 'hwp') return d.view.hasSelection(); const s = d.view.state; return Boolean(s?.range || s?.cells || s?.objs.length); },
  selectAll() { if (this.view) this.run('select_all', {}, { reveal: false, quiet: true }); else this.doc.view.selectAll(); },
  can(dir) { const d = this.doc; if (!d || d.kind === 'pdf') return false; return d.kind === 'md' ? d.view.can(dir) : Boolean(dir < 0 ? d.view.state?.undo : d.view.state?.redo); },
  undo(dir) { if (this.doc.kind === 'md') this.doc.view.undo(dir); else this.run(dir < 0 ? 'undo' : 'redo'); },
  async clipboard(kind, data = null) {
    const d = this.doc;
    if (d.kind !== 'hwp') { await d.view.clipboard(kind, data); return; }
    if (kind === 'copy' || kind === 'cut') {
      if (!this.hasSelection()) return;
      const r = this.run(kind);
      if (!r) return;
      this.copied = r;
      if (data) { data.setData('text/plain', r.text); if (r.html) data.setData('text/html', r.html); } else await native.clipboardWrite(r.text, r.html);
      return;
    }
    const got = data ? await fromEvent(data) : await readClipboard();
    const picture = got.picture && !got.text ? native.fromBase64(got.picture.split(',')[1]) : null;
    this.run('paste', { text: got.text, html: got.html, ...(kind === 'plain' ? { plain: true } : {}) }, { data: picture });
  },
  copyLook() { if (this.run('copy_format', {}, { reveal: false })) this.notice(T('모양을 복사했습니다. 바꿀 글자를 선택하고 Alt+Shift+C 를 누르세요', 'Look copied. Select text and press Alt+Shift+C')); },
  hang() { const s = this.view.state; const p = this.view.spotted; if (!p) return; const info = this.view.call('page_info'); const x = (p.x - this.view.at[p.page].x) / this.view.k / 7200 * 72 - info.left / 25.4 * 72; this.run('set_para', { indent: -Math.max(0, Math.round(x - s.format.para.left)) }); },
  columns(count) { this.run('page_setup', { columns: { count, gap: 8 } }); },
  removeHeader(foot) { this.run('batch', { commands: [0, 1, 2].map((apply) => ({ method: 'header', args: { foot, apply, delete: true } })) }); },
  cellBlock() {
    const s = this.view.state; const t = s.table;
    if (s.cells) { this.blockGrows = true; return; }
    this.run('select_cells', { from: [t.row, t.col] }, { quiet: true });
    this.blockAt = [t.row, t.col]; this.blockTo = [t.row, t.col]; this.blockGrows = false;
  },
  readOnly() { const on = !this.view.state.read_only; call('read_only', { doc: this.doc.engine, on }); this.view.refresh(false); },
  /** Something new is drawn with the mouse. */
  place(kind) {
    if (kind !== 'textbox') this.lastShape = kind;
    this.notice(T('넣을 곳에 마우스로 크기를 그리세요 (누르기만 하면 기본 크기)', 'Draw its size with the mouse (a click gives the usual size)'));
    if (['freehand', 'polygon', 'curve'].includes(kind)) { this.view.beginDrawing(kind, (shape) => this.run('insert_shape', shape, { reveal: false })); return; }
    this.view.beginPlacing((box) => { this.run('insert_shape', { kind, ...box }, { reveal: false }); if (kind === 'textbox') this.run('click', this.inside(box), { quiet: true, reveal: false }); });
  },
  inside(box) { const mm = 7200 / 25.4; return { page: box.page, x: (box.x + (box.width ?? 40) / 2) * mm, y: (box.y + 4) * mm, mode: 'word' }; },
  async insertPicture() {
    const files = await native.chooseFiles([{ name: T('그림', 'Pictures'), extensions: native.PICTURE_TYPES }]);
    for (const f of files) { const { name, bytes } = await native.openBytes(f, 'picture'); this.run('insert_picture', { data: native.toBase64(await forDocument(name, bytes)), desc: stem(name) }); }
  },
  async replacePicture() {
    const [f] = await native.chooseFiles([{ name: T('그림', 'Pictures'), extensions: native.PICTURE_TYPES }], { multiple: false });
    if (f) { const { name, bytes } = await native.openBytes(f, 'picture'); this.run('set_object', { picture: { data: native.toBase64(await forDocument(name, bytes)) } }); }
  },
  async savePicture() { const p = this.view.state.object.picture; const { data } = ask('picture_file', { doc: this.doc.engine, bin: p.bin }); await native.saveBytes(data, `picture.${p.ext}`, T('그림', 'Picture'), p.ext); },
  realSize() { const p = this.view.state.object.picture; if (p.pixels) this.run('set_object', { width: p.pixels[0] * 25.4 / 96, height: p.pixels[1] * 25.4 / 96 }); },
  async insertFile() {
    const [f] = await native.chooseFiles([{ name: T('문서', 'Documents'), extensions: native.OPEN_EXTENSIONS }], { multiple: false });
    if (!f) return;
    const { name, bytes } = await native.openBytes(f);
    this.run('insert_file', { name }, { data: bytes });
  },
  editObject() {
    const o = this.view.state.object;
    if (!o) return;
    if (o.type === 'equation') this.equation(o); else if (o.type === 'chart') this.chart(o); else if (o.type === 'textart') this.dialogs.objectProps('textart'); else if (o.type === 'textbox') this.run('caret', { pos: [...o.obj.slice(0, -2), ...o.obj.slice(-2), 0, 0, 0] }); else this.dialogs.objectProps();
  },
  async equation(o = null) { const r = await openWindow('equation', o ? { script: o.equation.script, size: o.equation.size, color: o.equation.color } : { script: '', size: this.view.state.format.char.size, color: '#000000' }); if (r) { if (o) this.run('set_object', { obj: o.obj, ...r }); else if (r.script) this.run('insert_equation', r); } },
  async chart(o = null) { const r = await openWindow('chart', { chart: o?.chart ?? null }); if (r) { if (o) this.run('set_object', { obj: o.obj, chart: r.chart }); else this.run('insert_chart', r); } },
  async symbols() { const r = await openWindow('symbols', {}); if (r?.text) this.run('insert_text', { text: r.text }); },
  async hanja() {
    if (!this.view.state.range) this.run('select_word', {}, { quiet: true });
    const word = this.view.call('selected_text');
    if (!word.trim()) { this.notice(T('바꿀 낱말을 선택하세요', 'Select the word first'), 'warning'); return; }
    const r = await openWindow('hanja', { word: word.trim() });
    if (r?.text) this.run('insert_text', { text: r.text });
  },
  textArtShapes() { return ['사다리꼴 1', '사다리꼴 2', '갈매기 위', '갈매기 아래', '오르막', '내리막', '오른쪽 줄임', '왼쪽 줄임', '사다리꼴 3', '사다리꼴 4', '리본 위', '리본 아래', '갈매기형 아래', '갈매기형', '나비넥타이', '육각형', '물결 1', '물결 2', '물결 3', '물결 4', '원통 왼쪽 기울임', '원통 오른쪽 기울임', '원통 아래 넓음', '원통 위 넓음', '곡선 위 1', '곡선 위 2', '곡선 아래 1', '곡선 아래 2', '손톱 뒤집음', '손톱', '은행잎 1', '은행잎 2', '오른쪽 부풀림', '왼쪽 부풀림', '위 부풀림', '아래 부풀림', '위 오목', '아래 오목', '오목', '볼록', '위 볼록', '아래 볼록', '직사각형', '왼쪽 원통', '원통', '오른쪽 원통', '원', '아래 곡선', '위 아치', '아래 아치', '한 줄 원 1', '한 줄 원 2', '세 줄 원 1', '세 줄 원 2', '두 줄 원'].map((ko, i) => [i, T(ko, ART[i])]); },
  openLink(url) {
    if (url.startsWith('#')) { this.run('goto', { bookmark: url.slice(1) }, { quiet: true }); return; }
    if (/^(https?|mailto|tel|ftp):/i.test(url)) native.openExternal(url); else this.notice(T('이 주소는 열지 않습니다', 'This address is not opened'), 'warning');
  },
  find(replace) { this.finding ??= { text: '', with: '', case: false, word: false, regex: false }; if (this.view?.state.range) { const t = this.view.call('selected_text'); if (t && !t.includes('\n') && t.length < 80) this.finding.text = t; } this.panel('left', 'find'); this.panels.focusFind(replace); },
  findStep(dir) { this.panels.findStep(dir); },

  // ───────────────────────── view
  zoomed() { const p = this.pager; if (!p) return; const s = this.settings; if (this.doc.kind === 'hwp' && (Math.abs(s.zoom - p.zoom) > 1e-4 || (s.zoomMode || null) !== p.mode)) { this.settings = { ...s, zoom: p.zoom, zoomMode: p.mode ?? '', across: p.across }; storeSettings(store, this.settings); } renderZoom(); this.ruler.draw(); },
  zoomTo(z) { if (this.doc.kind === 'md') this.doc.view.zoomTo(z); else this.pager.setZoom(z); renderZoom(); this.barState(); },
  zoomStep(dir) { if (this.doc.kind === 'md') this.doc.view.zoomStep(dir); else this.pager.stepZoom(dir); renderZoom(); },
  across(n) { this.pager.setAcross(n); this.settings.across = n; storeSettings(store, this.settings); this.barState(); },
  focusMode() { this.focused = !this.focused; this.render(); },
  fullscreen() { if (native.desktop) native.windowCommand('fullscreen'); else if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); },
  nextTheme() { this.set({ theme: nextThemeId(this.settings.theme) }); },
  themes() { const at = root.querySelector('[data-command="themeMenu"]') ?? root; showThemePicker(at, { theme: () => this.settings.theme, pick: (id) => this.set({ theme: id }), editCustom: () => this.settingsWindow('custom') }); },
  menuAt(items, key) { showMenu(items, this.anchor?.isConnected ? this.anchor : root.querySelector('#formatbar') ?? root, { key }); },
  menu(name, anchorId) { const el = root.querySelector(`#tabs [data-command="${anchorId}"]`) ?? this.anchor ?? root; showMenu(this.menus.parts[name](), el, { key: name }); },

  // ───────────────────────── windows
  async print(doc = this.doc) {
    const pages = doc.kind === 'md' ? 0 : doc.kind === 'pdf' ? doc.view.sizes.length : doc.view.state.pages;
    let engine = doc.engine; let made = 0;
    if (doc.kind === 'md') { made = call('open', { name: 'x.md' }, new TextEncoder().encode(await doc.view.text())).doc; engine = made; }
    await openWindow('print', { engine, name: doc.name, pages: pages || call('pages', { doc: engine }).length, page: doc.view.current ?? 0 });
    if (made) call('close', { doc: made });
  },
  settingsWindow(tab = '') { return openWindow('settings', { tab }); },
  shortcuts() { return openWindow('shortcuts', { rows: shortcutRows() }); },
  about() { return openWindow('about', { version: VERSION }); },
  guide(doc) { return native.openGuideWindow(doc === 'guide' ? T('사용 설명서', "User's guide") : T('튜토리얼', 'Tutorial'), doc); },
  async tutorial() { const { startTutorial } = await import('./tutorial.js'); startTutorial(this); },
  async compare() {
    const [f] = await native.chooseFiles([{ name: T('비교할 문서', 'The other document'), extensions: native.OPEN_EXTENSIONS }], { multiple: false });
    if (!f) return;
    const { name, bytes } = await native.openBytes(f);
    try { const { value } = ask('open', { name }, bytes); call('use', { doc: this.doc.engine }); const r = this.run('compare', { with: value.doc }); call('close', { doc: value.doc }); call('use', { doc: this.doc.engine }); if (r) { this.panel('bottom', 'comments'); this.notice(T('다른 곳을 변경 내용으로 표시했습니다', 'The differences are marked as changes'), 'success'); } } catch (error) { this.failed(error); }
  },
  async macro(what) {
    const v = this.view;
    if (what === 'record') {
      const on = !v.state.recording;
      const list = v.call('record', { on });
      if (!on && list.length) { this.macros.unshift({ name: `${T('매크로', 'Macro')} ${this.macros.length + 1}`, commands: list }); store.setItem('myhanguldocs.macros', JSON.stringify(this.macros.slice(0, 30))); this.notice(T(`명령 ${list.length}개를 기록했습니다`, `${list.length} commands recorded`), 'success'); } else if (on) this.notice(T('기록 중입니다. 다시 누르면 끝납니다', 'Recording. Press again to stop'));
      v.refresh(false);
      return;
    }
    const r = await openWindow('macro', { macros: this.macros, write: what === 'write', commands: call('commands') });
    if (!r) return;
    if (r.macros) { this.macros = r.macros; store.setItem('myhanguldocs.macros', JSON.stringify(this.macros)); }
    if (r.commands?.length) for (let i = 0; i < (r.times ?? 1); i += 1) if (this.run('play', { commands: r.commands }) === null) break;
  },

  // ───────────────────────── what the bars show
  fonts() { const own = [...new Set(call('fonts').map((f) => f.name ?? f).concat(this.view ? docFonts() : [], ['함초롬바탕', '함초롬돋움', '맑은 고딕', '바탕', '돋움', '굴림', '궁서', 'Arial', 'Times New Roman', 'Calibri', 'Georgia', 'Consolas']))]; return [...own, ...this.systemFonts.filter((f) => !own.includes(f))].filter((f) => !f.startsWith('HangulDocs')); },
  styles() { const v = this.view; if (!v) return []; const en = this.settings.language === 'en'; const key = `${v.id}.${v.version}.${en}`; if (this.styleKey !== key) { this.styleKey = key; this.styleList = v.call('styles').map((x) => ({ ...x, label: en && x.name_en ? x.name_en : x.name })); } return this.styleList; },
  render() { renderChrome(); },
  barState() { renderBarState(); },
};
const ART = ['Trapezoid 1', 'Trapezoid 2', 'Cascade up', 'Cascade down', 'Rising', 'Falling', 'Smaller right', 'Smaller left', 'Trapezoid 3', 'Trapezoid 4', 'Ribbon up', 'Ribbon down', 'Chevron down', 'Chevron', 'Bow tie', 'Hexagon', 'Wave 1', 'Wave 2', 'Wave 3', 'Wave 4', 'Cylinder tilted left', 'Cylinder tilted right', 'Cylinder wide below', 'Cylinder wide above', 'Curve up 1', 'Curve up 2', 'Curve down 1', 'Curve down 2', 'Fingernail turned', 'Fingernail', 'Ginkgo leaf 1', 'Ginkgo leaf 2', 'Swell right', 'Swell left', 'Swell up', 'Swell down', 'Hollow above', 'Hollow below', 'Hollow', 'Swell', 'Bulge above', 'Bulge below', 'Rectangle', 'Left cylinder', 'Cylinder', 'Right cylinder', 'Circle', 'Curve down', 'Arch up', 'Arch down', 'One-line circle 1', 'One-line circle 2', 'Three-line circle 1', 'Three-line circle 2', 'Two-line circle'];
const docFonts = () => { const c = app.view.state?.format.char; return c ? [c.font, ...Object.values(c.fonts ?? {})].filter(Boolean) : []; };
/** "1-3, 5" as page numbers from 0. */
const pick = (s, n) => s.split(/[,;]/).flatMap((p) => { const [a, b] = p.split('-').map((x) => Number(x)); if (!a) return []; const to = Math.min(n, b || a); return Array.from({ length: Math.max(0, to - a + 1) }, (_, i) => a - 1 + i); });
/** A text file whatever its letters are kept as: UTF-8, UTF-16, or the older Korean code. */
function textOf(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}
/** Pictures the engine does not keep as they are become PNG files. */
async function forDocument(name, bytes) {
  const e = native.extOf(name);
  if (!['webp', 'svg', 'avif'].includes(e)) return bytes;
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([bytes], { type: native.pictureMime(name) }));
  await img.decode();
  const k = e === 'svg' ? Math.max(1, 1200 / (img.naturalWidth || 300)) : 1;
  const c = Object.assign(document.createElement('canvas'), { width: Math.round((img.naturalWidth || 300) * k), height: Math.round((img.naturalHeight || 150) * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return native.fromBase64(c.toDataURL('image/png').split(',')[1]);
}

// ───────────────────────── the shell
const tip = (cmd) => { const k = keyOf(cmd); return `${cmd.label.replace(/…$/, '')}${k ? ` (${keyLabel(k)})` : ''}`; };
const toolButton = (id, cls = '') => { const cmd = app.commands[id]; return `<button class="tool-button ${cls}" data-command="${id}" title="${esc(tip(cmd))}" aria-label="${esc(cmd.label)}">${id === 'language' ? switchFlag(getLanguage()) : icon(cmd.icon)}</button>`; };
const split = (id, menu = app.commands[id].menu) => `<span class="split-button color-split">${toolButton(id)}<button class="tool-button split-arrow" data-open-menu="${menu}" data-for="${id}" title="${esc(app.commands[id].label)}" aria-label="${esc(app.commands[id].label)} ▾" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
const group = (ids) => `<div class="tool-group">${ids.map((id) => (id.startsWith('*') ? split(id.slice(1)) : toolButton(id))).join('')}</div>`;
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
        <div id="formatbar" role="toolbar" aria-label="${esc(T('서식 도구', 'Format'))}"></div>
        <div id="editor-grid">
          <aside id="left-panel" class="side-panel" aria-label="${esc(T('도구', 'Tools'))}"></aside>
          <div class="splitter vertical panel-split" data-split="left" role="separator" aria-orientation="vertical" title="${esc(T('패널 너비 조절', 'Width of the panel'))}"></div>
          <section id="center">
            <div id="tabs"></div>
            <div id="message-bar" hidden></div>
            <div id="ruler" aria-hidden="true"></div>
            <div id="doc-row"><div id="doc-host"></div></div>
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
  app.ruler.mount(root.querySelector('#ruler'));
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
  const kind = app.onStart ? 'start' : app.doc.kind;
  if (barKind === kind) return;
  barKind = kind;
  const files = ['new', 'open', 'save', 'saveAs', 'print'];
  const left = {
    start: [['new', 'newMarkdown', 'open']],
    hwp: [files, ['undo', 'redo'], ['cut', 'copy', 'paste', 'copyLook'], ['*table', 'picture', '*shapes', 'textArt', 'chart', 'equation', 'symbol'], ['link', 'footnote', 'memo', 'toc', 'header', 'footer', 'pageNumber'], ['newPage', 'pageBreak', 'pageSetup'], ['find', 'track'], zoomBox()],
    md: [files, ['undo', 'redo'], ['cut', 'copy', 'paste'], ['find'], ['mdPreview', 'mdOnlyPreview'], ['mdTags', 'mdPictures'], ['toHwp', 'exportPdf'], zoomBox()],
    pdf: [['new', 'open', 'saveAs', 'print'], ['areaSelect', 'copy', 'areaSave', 'find'], ['toHwp', 'toMarkdown'], ['zoomWidth', 'zoomPage', 'onePage', 'twoPages'], zoomBox()],
  }[kind];
  root.querySelector('#toolbar').innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">${groups(left)}</div><span class="grow"></span><div class="toolbar-right tool-group"><button class="tool-button" data-command="aiPanel" title="${esc(tip(app.commands.aiPanel))}" aria-label="${esc(app.commands.aiPanel.label)}">${icon('aiPanel')}</button><span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${esc(app.commands.themeMenu.label)}" aria-label="${esc(app.commands.themeMenu.label)}" aria-haspopup="true">${icon('chevronDown')}</button></span>${['language', 'settings', 'about'].map((id) => toolButton(id)).join('')}</div></div>`;
  const bar = root.querySelector('#formatbar');
  bar.hidden = kind === 'pdf' || kind === 'start';
  if (kind === 'hwp') {
    bar.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left"><div class="tool-group format-fields">
      <select id="fb-style" class="fb-style" data-icon="styles" title="${esc(T('스타일', 'Style'))}" aria-label="${esc(T('스타일', 'Style'))}"></select>
      <select id="fb-font" class="fb-font" data-icon="font" title="${esc(T('글꼴', 'Font'))}" aria-label="${esc(T('글꼴', 'Font'))}"></select>
      <span class="stepper fb-size" title="${esc(T('글자 크기', 'Letter size'))}"><button class="tool-button stepper-button-tool" data-command="shrink" title="${esc(tip(app.commands.shrink))}" aria-label="${esc(app.commands.shrink.label)}">${icon('minus')}</button><input class="stepper-value" id="fb-size" type="text" inputmode="decimal" aria-label="${esc(T('글자 크기', 'Letter size'))}"/><span class="stepper-unit" aria-hidden="true">pt</span><button class="tool-button stepper-button-tool" data-command="grow" title="${esc(tip(app.commands.grow))}" aria-label="${esc(app.commands.grow.label)}">${icon('plus')}</button></span>
      <span class="stepper fb-line split-button" title="${esc(T('줄 간격', 'Line spacing'))}"><span class="stepper-icon" aria-hidden="true">${icon('lineSpacing')}</span><input class="stepper-value" id="fb-line" type="text" inputmode="decimal" aria-label="${esc(T('줄 간격', 'Line spacing'))}"/><button class="tool-button split-arrow" data-open-menu="lineSpacing" title="${esc(T('줄 간격', 'Line spacing'))}" aria-label="${esc(T('줄 간격', 'Line spacing'))} ▾" aria-haspopup="true">${icon('chevronDown')}</button></span></div>
      <span class="tool-sep" aria-hidden="true"></span>${groups([['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript'], ['*textColor', '*highlight', 'clearFormat'], ['align_justify', 'align_left', 'align_center', 'align_right', 'align_distribute'], ['*bullets', '*numbering', 'outlineOn'], ['indentLess', 'indentMore'], ['charShape', 'paraShape']])}</div></div>`;
    styleKey = ''; fontKey = '';
  } else if (kind === 'md') { bar.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">${app.doc.view.tools((list) => list.map((g) => `<div class="tool-group">${g.map(([id, name, glyph]) => `<button class="tool-button" data-md="${id}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>'))}</div></div>`; }
  requestAnimationFrame(minimum);
}
/** The window never gets narrower than its bars. */
let least = 0;
function minimum() {
  const need = Math.max(...['#toolbar', '#formatbar'].map((q) => { const bar = root.querySelector(q); const inner = bar?.querySelector('.toolbar-inner'); if (!inner || bar.hidden || !bar.offsetWidth) return 0; return [...inner.querySelectorAll('.toolbar-left, .toolbar-right')].reduce((s, el) => s + [...el.children].reduce((w, c) => w + c.getBoundingClientRect().width + 6, 0), 40); }), menuWidth());
  const w = Math.ceil(Math.max(900, need));
  if (Math.abs(w - least) > 4) { least = w; native.setMinimumSize(Math.round(w * uiZoom()), Math.round(600 * uiZoom())); }
}
const menuWidth = () => [...root.querySelector('#menubar').children].reduce((w, el) => w + (el.classList.contains('menubar-drag') || el.classList.contains('titlebar-doc') ? 0 : el.getBoundingClientRect().width + 4), 60);

function renderChrome() {
  const s = app.settings;
  const c = root.classList;
  c.toggle('on-start', app.onStart); c.toggle('left-closed', !s.leftOpen || app.focused); c.toggle('right-closed', !s.rightOpen || app.focused); c.toggle('bottom-closed', !s.bottomOpen || app.focused);
  c.toggle('no-status', !s.showStatusBar); c.toggle('no-ruler', !s.showRuler || app.doc?.kind !== 'hwp'); c.toggle('focus-mode', app.focused); c.toggle('no-formatbar', app.doc?.kind === 'pdf');
  const most = Math.max(240, Math.floor(root.clientWidth * 0.4));
  root.style.setProperty('--left-width', `${Math.min(most, s.leftWidth)}px`); root.style.setProperty('--right-width', `${Math.min(most, s.rightWidth)}px`); root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  renderMenubar(); renderBars(); renderBarState(); renderTabs(); messageBar();
  if (!app.onStart) { app.panels.render(); app.ruler.draw(); }
  renderStatus(); renderZoom();
  const d = app.onStart ? null : app.doc;
  native.setWindowTitle(d ? `${app.dirty(d) ? '● ' : ''}${d.name} — MyHangulDocs` : `MyHangulDocs v${VERSION}`);
}
function renderMenubar() {
  const d = app.onStart ? null : app.doc;
  const window_ = (id, glyph, name) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`;
  const panel = (id) => { const cmd = app.commands[id]; const on = cmd.checked(); return `<button class="titlebar-button ${on ? 'active' : ''}" data-command="${id}" aria-pressed="${on}" title="${esc(tip(cmd))}" aria-label="${esc(cmd.label)}">${icon(cmd.icon)}</button>`; };
  const open = menuKey();
  root.querySelector('#menubar').innerHTML = `<div class="app-brand" data-window-drag title="MyHangulDocs v${VERSION}"><img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag/><span class="app-brand-name" data-window-drag>MyHangulDocs</span><span class="app-brand-version" data-window-drag>v${VERSION}</span></div>
    <button class="menubar-item menubar-home ${app.onStart ? 'current' : ''}" data-command="home" title="${esc(T('시작 화면', 'Start page'))}" aria-pressed="${app.onStart}">${icon('home')}<span>${esc(T('홈', 'Home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>
    ${Object.entries(app.menus.bar).map(([id, [name, glyph]]) => `<button class="menubar-item ${open === id ? 'open' : ''}" data-menu="${id}" role="menuitem" aria-haspopup="true" title="${esc(name)}">${icon(glyph)}<span>${esc(name)}</span></button>`).join('')}
    ${d ? `<span class="titlebar-doc ${app.dirty(d) ? 'dirty' : ''}" data-window-drag title="${esc(d.path ?? d.name)}">${icon(fileIcon(`x.${d.format}`), 'icon tiny')}<span class="titlebar-doc-name" data-window-drag>${esc(d.name)}</span><span class="titlebar-doc-dirty" aria-hidden="true">●</span></span>` : ''}<div class="menubar-drag" data-window-drag></div>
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
  host.innerHTML = `<div class="tab-strip" role="tablist">${app.docs.map((d) => `<div class="tab ${d === app.doc ? 'active' : ''} ${app.dirty(d) ? 'dirty' : ''}" data-tab="${d.id}" role="tab" aria-selected="${d === app.doc}" title="${esc(d.path ?? d.name)}">${icon(fileIcon(`x.${d.format}`), 'icon tiny')}<span class="tab-name">${esc(d.name)}</span><span class="tab-dirty" aria-hidden="true">●</span><button class="tab-close" data-tab-close="${d.id}" title="${esc(T('닫기', 'Close'))}" aria-label="${esc(T('닫기', 'Close'))}">${icon('close')}</button></div>`).join('')}</div>
    <span class="tab-tools">${more.map(([, dir, glyph, name]) => `<button class="tab-scroll" data-tab-scroll="${dir}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`).join('')}<button class="tab-add" data-command="newMenu" title="${esc(T('새로 만들기', 'New'))}" aria-label="${esc(T('새로 만들기', 'New'))}">${icon('plus')}</button></span>`;
  const strip = host.querySelector('.tab-strip');
  strip.addEventListener('scroll', tabScroll, { passive: true });
  strip.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  tabScroll();
}
function tabScroll() { const strip = root.querySelector('.tab-strip'); const [a, b] = root.querySelectorAll('[data-tab-scroll]'); if (!strip || !a) return; a.disabled = strip.scrollLeft <= 0; b.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1; }
function markTab(doc) { const on = app.dirty(doc); root.querySelector(`[data-tab="${doc.id}"]`)?.classList.toggle('dirty', on); const t = root.querySelector('.titlebar-doc'); if (t && t.classList.contains('dirty') !== on) { t.classList.toggle('dirty', on); native.setWindowTitle(`${on ? '● ' : ''}${doc.name} — MyHangulDocs`); } }

let styleKey = ''; let fontKey = '';
function renderBarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], #formatbar [data-command], #toolbar [data-for], #formatbar [data-for]')) {
    const cmd = app.commands[el.dataset.command ?? el.dataset.for];
    if (!cmd) continue;
    el.disabled = !usable(app, cmd);
    if (el.dataset.for || !cmd.checked) continue;
    const on = !el.disabled && Boolean(cmd.checked());
    el.classList.toggle('active', on); el.setAttribute('aria-pressed', String(on));
  }
  const st = app.view?.state;
  if (!st || barKind !== 'hwp') { app.doc?.view?.barState?.(root); return; }
  const f = st.format; const style = root.querySelector('#fb-style'); if (!style) return; const font = root.querySelector('#fb-font');
  const styles = app.styles(); const sk = styles.map((x) => x.label).join();
  if (styleKey !== sk) { styleKey = sk; style.innerHTML = styles.map((x) => `<option value="${x.id}" data-icon="${x.kind === 'char' ? 'letterShape' : 'paraShape'}">${esc(x.label)}</option>`).join(''); }
  const id = String(f.style?.id ?? f.style ?? 0);
  if (style.value !== id || !selectButton(style)) setSelectValue(style, id);
  const name = (f.char_mixed ?? []).includes?.('font') ? '' : f.char.font;
  if (fontKey !== 'x' + app.systemFonts.length || (name && ![...font.options].some((o) => o.value === name))) { fontKey = 'x' + app.systemFonts.length; font.innerHTML = [...new Set([name, ...app.fonts()].filter(Boolean))].map((x) => `<option value="${esc(x)}" data-font="${esc(x)}">${esc(x)}</option>`).join(''); }
  if (font.value !== name) setSelectValue(font, name);
  const size = root.querySelector('#fb-size'); const line = root.querySelector('#fb-line');
  if (document.activeElement !== size) size.value = (f.char_mixed ?? []).includes?.('size') ? '' : String(Math.round(f.char.size * 10) / 10);
  if (document.activeElement !== line) line.value = `${Math.round(f.para.line_spacing * 10) / 10}${f.para.line_spacing_kind === 'percent' ? '%' : ''}`;
}
function renderZoom() {
  const d = app.onStart ? null : app.doc;
  const z = d ? `${Math.round((d.kind === 'md' ? d.view.zoom : d.view.zoom) * 100)}%` : '';
  const a = root.querySelector('#zoom-value'); if (a && document.activeElement !== a) a.value = z;
  const b = root.querySelector('.status-zoom-value'); if (b) b.textContent = z;
}
function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const d = app.onStart ? null : app.doc; const st = app.view?.state;
  const item = (glyph, text, title, cmd = '', cls = '') => (cmd ? `<button class="status-item ${cls}" data-command="${cmd}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></button>` : `<span class="status-item ${cls}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></span>`);
  const list = [];
  if (st) {
    const zones = { header: T('머리말', 'Header'), footer: T('꼬리말', 'Footer'), note: T('주석', 'Note'), master: T('바탕쪽', 'Master page'), inner: st.table ? T('표', 'Table') : T('글상자', 'Text box') };
    if (!d.saidStats) d.saidStats = { at: 0 };
    list.push(item('pagesPanel', `${st.page + 1} / ${st.pages} ${T('쪽', 'pages')}`, T('현재 쪽 / 전체 (눌러서 찾아가기)', 'Page (press to go to one)'), 'goTo'));
    if (st.sections > 1) list.push(item('sectionBreak', `${st.section + 1} / ${st.sections} ${T('구역', 'sections')}`, T('구역', 'Section'), 'sectionSetup'));
    list.push(item('position', T(`${st.row}줄 ${st.column}칸`, `Line ${st.row}, column ${st.column}`), T('줄과 칸', 'Line and column')));
    if (zones[st.zone]) list.push(item(st.zone === 'footer' ? 'footer' : st.zone === 'note' ? 'footnote' : st.zone === 'inner' ? (st.table ? 'table' : 'textBoxIcon') : 'header', zones[st.zone], T('누르면 본문으로 돌아갑니다', 'Press to go back to the text'), 'leave', 'modified'));
    if (st.track) list.push(item('trackChanges', T('추적 중', 'Tracking'), T('변경 내용 추적', 'Track changes'), 'track', 'modified'));
    if (st.recording) list.push(item('macroRecord', T('기록 중', 'Recording'), T('매크로 기록', 'Macro'), 'macroRecord', 'modified'));
    if (st.read_only) list.push(item('lock', T('읽기 전용', 'Read only'), T('읽기 전용', 'Read only'), 'readOnly', 'modified'));
  } else if (d?.kind === 'pdf') list.push(item('pagesPanel', `${(d.view.current ?? 0) + 1} / ${d.view.sizes.length} ${T('쪽', 'pages')}`, T('쪽', 'Page')));
  else if (d) list.push(item('position', d.view.where(), T('줄과 칸', 'Line and column')));
  else list.push(item('home', T('시작 화면', 'Start page'), ''));
  if (d) list.push(item(fileIcon(`x.${d.format}`), d.format.toUpperCase(), T('파일 형식', 'File format')));
  const m = app.message;
  if (m) list.push(`<span class="status-notice ${m.kind}">${icon({ error: 'error', warning: 'warning', success: 'check' }[m.kind] ?? 'info')}<span>${esc(m.text)}</span></span>`);
  const views = d && d.kind !== 'md' ? `<span class="status-views">${['onePage', 'twoPages', 'zoomWidth', 'zoomPage'].map((id) => { const cmd = app.commands[id]; return `<button class="status-item ${cmd.checked() ? 'active' : ''}" data-command="${id}" title="${esc(cmd.label)}" aria-label="${esc(cmd.label)}">${icon(cmd.icon)}</button>`; }).join('')}</span>` : '';
  const zoom = d ? `<span class="stepper status-zoom"><button class="stepper-button" data-command="zoomOut" title="${esc(tip(app.commands.zoomOut))}" aria-label="${esc(app.commands.zoomOut.label)}">${icon('minus')}</button><button class="stepper-value status-zoom-value" data-command="zoom100" title="100%">${Math.round(d.view.zoom * 100)}%</button><button class="stepper-button" data-command="zoomIn" title="${esc(tip(app.commands.zoomIn))}" aria-label="${esc(app.commands.zoomIn.label)}">${icon('plus')}</button></span>` : '';
  const html = `${list.join('')}<span class="grow"></span>${views}${zoom}<span class="status-grip-space"></span>`;
  if (bar.said !== html) { bar.said = html; bar.innerHTML = html; }
}
/** What the caret stands in, when that is not the text itself. */
function messageBar() {
  const bar = root.querySelector('#message-bar');
  const st = app.onStart ? null : app.view?.state;
  const zone = { header: T('머리말을 편집하고 있습니다', 'You are editing the header'), footer: T('꼬리말을 편집하고 있습니다', 'You are editing the footer'), master: T('바탕쪽을 편집하고 있습니다', 'You are editing the master page') }[st?.zone];
  const text = zone ?? (st?.form_mode ? T('양식 모드: 누름틀과 양식 개체만 채울 수 있습니다', 'Form mode: only fields can be filled in') : '');
  const command = zone ? 'leave' : 'formMode';
  if (bar.said === text && bar.lang === getLanguage()) return;
  bar.said = text; bar.lang = getLanguage(); bar.hidden = !text;
  bar.innerHTML = text ? `${icon('info')}<span class="grow">${esc(text)}</span><button class="small-button" data-command="${command}" title="${esc(app.commands[command].label)}">${icon('close')}<span>${esc(zone ? T('본문으로 돌아가기', 'Back to the text') : T('양식 모드 끝내기', 'Leave form mode'))}</span></button>` : '';
}

// ───────────────────────── keys
/** The name of a pressed key, as the commands write it. */
function pressed(e) {
  const code = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit(\d)$/.exec(e.code)?.[1] ?? { BracketLeft: '[', BracketRight: ']', Comma: ',', Minus: '-', Equal: '=', NumpadAdd: 'Num+', NumpadSubtract: 'Num-', Escape: 'Esc', Space: 'Space' }[e.code] ?? e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${code}`;
}
let keyMap = null; let chord = null;
function keys() {
  if (keyMap) return keyMap;
  keyMap = new Map();
  for (const cmd of Object.values(app.commands)) for (const k of (cmd.key ?? '').split(' | ').map((x) => x.trim()).filter(Boolean)) { if (!keyMap.has(k)) keyMap.set(k, []); keyMap.get(k).push(cmd); }
  // Of two commands on one key, the one for a special place (a table, an object) comes first.
  for (const l of keyMap.values()) l.sort((a, b) => Number(Boolean(b.when)) - Number(Boolean(a.when)));
  return keyMap;
}
function keydown(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return false;
  const key = pressed(event);
  const map = keys();
  if (chord) {
    const full = `${chord}, ${key.replace(/^Ctrl\+/, '')}`; chord = null; app.message = null; renderStatus();
    const cmd = map.get(full)?.find((x) => usable(app, x));
    if (cmd) app.act(cmd.id);
    return true;
  }
  const single = key.length === 1;
  const st = app.view?.state;
  if (single && !(st?.objs.length || st?.cells)) return false;
  const cmd = map.get(key)?.find((x) => usable(app, x));
  if (cmd && !(app.doc?.kind !== 'hwp' && ['Ctrl+X', 'Ctrl+C', 'Ctrl+V', 'Ctrl+A'].includes(key)) && !['Ctrl+X', 'Ctrl+C', 'Ctrl+V'].includes(key)) { app.act(cmd.id); return true; }
  if ([...map.keys()].some((k) => k.startsWith(`${key}, `)) && usable(app, { for: 'hwp' })) { chord = key; app.notice(`${key} … ${T('다음 글쇠를 누르세요', 'press the next key')}`); return true; }
  return app.view ? navigate(event, key, st) : false;
}
/** The keys that move the caret and write. */
function navigate(e, key, st) {
  const v = app.view; const extend = e.shiftKey; const ctrl = e.ctrlKey || e.metaKey;
  const quiet = { quiet: true };
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (e.altKey && !arrow) return false;
  if (arrow && st.objs.length) {
    if (ctrl || extend) { const o = st.object; if (o) app.run('set_object', { width: Math.max(1, o.width + arrow[0]), height: Math.max(1, o.height + arrow[1]) }, { reveal: false }); } else app.run('move_object', { dx: arrow[0], dy: arrow[1] }, { reveal: false });
    return true;
  }
  if (arrow && st.cells) {
    const t = st.table;
    if (ctrl) { const [r0, r1, c0, c1] = st.cells; app.run('table', arrow[0] ? { op: 'move_col', index: c1, by: arrow[0] * (c1 - c0 + 1) } : { op: 'move_row', index: r1, by: arrow[1] * (r1 - r0 + 1) }, { reveal: false }); return true; }
    const at = app.blockTo ?? [t.row, t.col]; const to = [clamp(at[0] + arrow[1], 0, t.rows - 1), clamp(at[1] + arrow[0], 0, t.cols - 1)];
    if (!extend && !app.blockGrows) app.blockAt = to;
    app.blockTo = to;
    app.run('select_cells', { from: app.blockAt ?? to, to }, quiet);
    return true;
  }
  if (arrow) {
    const back = arrow[0] < 0 || arrow[1] < 0;
    app.run('move', { unit: arrow[0] ? (ctrl ? 'word' : 'char') : ctrl ? 'para' : 'line', back, extend }, quiet);
    return true;
  }
  switch (e.key) {
    case 'Home': case 'End': app.run('move', { unit: ctrl ? 'document' : e.key === 'Home' ? 'home' : 'end', back: e.key === 'Home', extend }, quiet); return true;
    case 'PageUp': case 'PageDown': app.run('move', { unit: 'page', back: e.key === 'PageUp', extend }, quiet); return true;
    case 'Enter':
      if (v.drawing) { v.endDrawing(); return true; }
      if (st.objs.length) { app.editObject(); return true; }
      app.run('enter'); return true;
    case 'Tab':
      if (st.table && !st.objs.length && !ctrl) { app.run('move', { unit: 'cell', back: extend }, quiet); return true; }
      if (!ctrl) { app.run('insert_text', { text: '\t' }); return true; }
      return false;
    case 'Backspace': app.run(st.cells ? 'table' : 'backspace', st.cells ? { op: 'clear' } : ctrl ? { unit: 'word' } : {}); return true;
    case 'Delete': app.run(st.cells ? 'table' : 'delete', st.cells ? { op: 'clear' } : ctrl ? { unit: 'word' } : {}); return true;
    case 'Escape':
      if (v.placing || v.drawing) { v.stopPlacing(); return true; }
      if (st.cells) { app.run('caret', { pos: st.head }, quiet); return true; }
      if (st.objs.length || st.zone !== 'body') app.run('leave', {}, quiet); else if (st.range) app.run('caret', { pos: st.head }, quiet); else if (app.focused) app.focusMode();
      return true;
    default: return false;
  }
}
function shortcutRows() {
  const rows = [];
  for (const [, [name,, items]] of Object.entries(app.menus.bar)) {
    const list = [];
    const walk = (l) => { for (const x of l) if (x !== 'sep') { if (x.items) walk(x.items); else if (x.id && app.commands[x.id]?.key) list.push([x.label.replace(/…$/, ''), app.commands[x.id].key.split(' | ').map((k) => k.trim()).join('  ·  '), app.commands[x.id].icon]); } };
    walk(items());
    if (list.length) rows.push([name, list.filter((x, i) => list.findIndex((y) => y[0] === x[0]) === i)]);
  }
  rows.push([T('커서와 선택', 'Caret and selection'), [[T('글자/낱말 단위로', 'By letters / words'), '← →  ·  Ctrl+← →', 'pointer'], [T('줄/문단 단위로', 'By lines / paragraphs'), '↑ ↓  ·  Ctrl+↑ ↓', 'lineNumbers'], [T('줄의 처음/끝', 'Start / end of the line'), 'Home  ·  End', 'stepBack'], [T('문서의 처음/끝', 'Start / end of the document'), 'Ctrl+Home  ·  Ctrl+End', 'fileNew'], [T('선택하며 이동', 'Selecting'), 'Shift+…', 'selectAll'], [T('다음/이전 셀', 'Next / previous cell'), 'Tab  ·  Shift+Tab', 'table'], [T('셀 크기 조절 (셀 블록)', 'Size of cells (cell block)'), 'Ctrl+← → ↑ ↓', 'cellBlock'], [T('개체 옮기기 / 크기', 'Move / size an object'), '← → ↑ ↓  ·  Shift+← →', 'objectProps']]]);
  return rows;
}

// ───────────────────────── events
function wire() {
  root.addEventListener('mousedown', (event) => {
    // The bars leave the caret where it is.
    if (event.target.closest('#menubar, #toolbar, #formatbar, #statusbar, .side-panel, #bottom-panel, #tabs') && !event.target.closest('input, textarea, select, [contenteditable], .splitter')) event.preventDefault();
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
    if ((el = at('[data-open-menu]'))) { const m = app.menus.parts[el.dataset.openMenu]; if (m) { if (el.dataset.openMenu === 'tableGrid') tableGrid(el); else showMenu(m(), el, { key: el.dataset.openMenu }); } return; }
    if ((el = at('[data-menu]'))) { if (menuKey() === el.dataset.menu) closeMenu(); else openMenu(el.dataset.menu); return; }
    if ((el = at('[data-tab]'))) { const d = app.docs.find((x) => x.id === Number(el.dataset.tab)); if (d !== app.doc) app.show(d); return; }
    if ((el = at('[data-tab-scroll]'))) { root.querySelector('.tab-strip').scrollBy({ left: Number(el.dataset.tabScroll) * 180, behavior: 'smooth' }); return; }
    if ((el = at('[data-md]'))) { app.anchor = el; app.doc.view.deed(el.dataset.md); return; }
    if ((el = at('[data-window]'))) { if (el.dataset.window === 'close') app.exit(); else native.windowCommand(el.dataset.window); }
  });
  root.addEventListener('pointerover', (event) => { const m = event.target.closest('[data-menu]'); if (m && menuKey() && Object.hasOwn(app.menus.bar, menuKey()) && menuKey() !== m.dataset.menu && !menusInWindow()) openMenu(m.dataset.menu); });
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const tab = event.target.closest('[data-tab]');
    if (tab) { const d = app.docs.find((x) => x.id === Number(tab.dataset.tab)); if (d !== app.doc) app.show(d); showMenu(app.menus.list('save', 'saveAs', 'print', 'sep', 'reveal', 'sep', 'close', 'closeOthers', 'closeAll'), { left: event.clientX, top: event.clientY }); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.id === 'fb-style') { app.run('apply_style', { id: Number(el.value) }); app.view.focus(); }
    if (el.id === 'fb-font') { app.run('set_char', { font: el.value }); app.view.focus(); }
    if (el.id === 'fb-size') { const n = parseFloat(el.value); if (n) app.run('set_char', { size: n }); app.view.focus(); }
    if (el.id === 'fb-line') { const n = parseFloat(el.value); if (n) app.run('set_para', { line_spacing: n }); app.view.focus(); }
    if (el.id === 'zoom-value') { const n = parseFloat(el.value); if (n) app.zoomTo(clamp(n / 100, 0.1, 5)); el.blur(); }
  });
  root.addEventListener('focusin', (event) => { if (event.target.matches?.('.stepper-value')) event.target.select?.(); });
  root.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches?.('.stepper-value')) event.target.blur(); });
  // Keys outside the text (the start page, a panel): commands still work.
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || dialogOpen() || event.isComposing) return;
    const field = event.target.closest?.('input, textarea, select, [contenteditable]');
    if (field && !(event.ctrlKey && ['s', 'o', 'p', 'f', 'h'].includes(event.key.toLowerCase())) && !/^F\d+$/.test(event.key)) return;
    if (!field && !event.ctrlKey && !event.altKey && !/^F\d+$/.test(event.key)) return;
    if (keydown(event)) event.preventDefault();
  });
  addEventListener('resize', () => { if (!app.onStart) { renderChrome(); app.ruler.draw(); } });
  document.addEventListener('wheel', (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
}
function resizePanel(event, side) {
  event.preventDefault();
  const s = app.settings; const x0 = event.clientX; const y0 = event.clientY;
  const key = { left: 'leftWidth', right: 'rightWidth', bottom: 'bottomHeight' }[side];
  const from = side === 'bottom' ? root.querySelector('#bottom-panel').offsetHeight : root.querySelector(`#${side}-panel`).offsetWidth;
  let now = from;
  const move = (e) => { const d = side === 'left' ? e.clientX - x0 : side === 'right' ? x0 - e.clientX : y0 - e.clientY; now = side === 'bottom' ? clamp(from + d, 90, 520) : clamp(from + d, 240, Math.floor(root.clientWidth * 0.4)); root.style.setProperty({ left: '--left-width', right: '--right-width', bottom: '--bottom-height' }[side], `${now}px`); };
  const up = () => { removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); if (now !== s[key]) app.set({ [key]: Math.round(now) }); };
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
  pop.addEventListener('click', (e) => { const { r: rr, c } = e.target.dataset; if (!rr) return; close(); app.run('insert_table', { rows: Number(rr), cols: Number(c), inline: true }); app.view.focus(); });
  document.addEventListener('pointerdown', close, true);
}

// ───────────────────────── drafts: what was not saved comes back after a crash
let draftTimer = 0;
function keepDrafts() {
  clearInterval(draftTimer);
  const m = app.settings.autosaveMinutes;
  if (m) draftTimer = setInterval(() => { for (const d of app.docs) if (d.draftDue && d.kind !== 'pdf' && app.dirty(d)) { d.draftDue = false; drafts.keep(d, () => app.bytesFor(d, d.kind === 'md' ? 'md' : 'hwp', { copy: true })).catch(() => {}); } }, m * 60000);
}
async function offerDrafts() {
  const list = await drafts.list().catch(() => []);
  if (!list.length || !app.settings.restoreSession) return;
  const r = await app.dialogs.confirm({ title: T('저장하지 않은 문서', 'Documents not saved'), message: T(`지난번에 저장하지 못한 문서가 ${list.length}개 있습니다. 열까요?`, list.length === 1 ? 'A document was not saved last time. Open it?' : `${list.length} documents were not saved last time. Open them?`), detail: list.map((d) => d.name).join(', ').slice(0, 300), icon: 'recoverDocs', yes: T('열기', 'Open'), no: T('버리기', 'Discard') });
  for (const x of list) { if (r === 'yes') { const d = await app.openBytes({ name: x.kind === 'md' ? 'x.md' : 'x.hwp', bytes: x.bytes, web: true }); if (d) Object.assign(d, { name: x.name, path: x.path, format: x.format, touched: true }); } if (r === 'yes' || r === 'no') await drafts.forget(x.key); }
  app.render();
}

async function main() {
  app.dialogs = makeDialogs(app);
  app.commands = makeCommands(app);
  app.menus = makeMenus(app);
  // Names follow the language: the menus are made anew when it changes.
  const lang = () => { app.menus = makeMenus(app); keyMap = null; };
  const setWas = app.set;
  app.set = function set(patch) { if (patch.language && patch.language !== app.settings.language) { setLanguage(patch.language); app.commands = makeCommands(app); lang(); app.samples = null; } setWas.call(app, patch); };
  app.assistant = new Assistant(app);
  app.panels = makePanels(app);
  app.ruler = makeRuler(app);
  app.start = makeStart(app);
  try { app.macros = JSON.parse(store.getItem('myhanguldocs.macros') ?? '[]'); } catch { app.macros = []; }
  onFault(() => app.notice(T('문서 엔진이 멈췄습니다. 저장한 뒤 다시 시작해 주세요', 'The engine stopped. Save and start again'), 'error'));
  try { await start(); } catch (error) { root.textContent = `${T('문서 엔진을 시작할 수 없습니다', 'The engine cannot start')}: ${error.message}`; native.showWindow(); return; }
  setup(app.settings.author);
  if (native.desktop) serveWindows(app);
  renderShell();
  wire();
  native.showWindow();
  watchSystemLook(() => { if (app.settings.theme === 'system' || app.settings.followContrast) { applyTheme(themeNow(app.settings)); app.render(); } });
  native.onWindowResized(async () => { const m = await native.isMaximized(); if (m !== app.maximized) { app.maximized = m; renderMenubar(); } });
  const leave = async () => app.closeAll();
  leave.hasUnsaved = () => app.docs.some((d) => app.dirty(d));
  native.onCloseRequested(leave);
  native.onFileDrop((files, at) => app.dropped(files, at), (on, at, names) => {
    // Pictures over a Markdown text: a line shows where they will come to lie, instead of the sign over all.
    const md = app.doc?.kind === 'md' && !app.onStart; const into = md && (names ? names.length > 0 && names.every((n) => native.isPicture(n)) : !on);
    root.classList.toggle('dropping', on && !into);
    if (md) { if (on && into && at) app.doc.view.ed.pointing(at.x, at.y); else if (!on) app.doc.view.ed.hint(null); }
  });
  native.onOpenFiles((paths) => { for (const path of paths) app.openPath(path); });
  native.systemFonts().then((l) => { app.systemFonts = l; if (!app.onStart) app.barState(); });
  native.setBackendLanguage(app.settings.language);
  import('./outside.js').then(({ makeOutside }) => { app.outside = makeOutside(app); app.outside.apply(); }).catch(() => {});
  // The guide's window asks for its text to be printed: the print window is the documents' own.
  new BroadcastChannel('myhanguldocs-print').onmessage = async ({ data }) => { native.focusWindow('main'); const { printGuide } = await import('./help.js'); printGuide(data.markdown, data.title).catch((error) => app.failed(error)); };
  keepDrafts();
  const files = await native.startupFiles().catch(() => []);
  for (const path of files) await app.openPath(path);
  if (!app.docs.length && !app.settings.showStartPage) app.newDoc();
  app.ready = true;
  if (!globalThis.__myhanguldocsQuiet && !new URLSearchParams(location.search).has('quiet')) { await offerDrafts(); app.start.askTutorial(); }
}
/** Files let go over the window: pictures go into the document, the rest is opened. */
app.dropped = async (files, at) => {
  if (app.doc?.kind === 'md' && !app.onStart) {
    const pictures = files.filter((f) => native.isPicture(f.file?.name ?? f.path));
    if (pictures.length) await app.doc.view.dropPictures(pictures, at).catch((error) => app.failed(error));
    files = files.filter((f) => !pictures.includes(f));
  }
  for (const f of files) {
    const name = f.file?.name ?? f.path;
    if (app.view && !app.onStart && native.isPicture(name)) {
      const { bytes } = await native.openBytes(f, 'picture');
      const p = at && app.view.pointAt(at.x, at.y);
      if (p && !p.off) app.run('click', { page: p.page, x: p.x, y: p.y }, { quiet: true, reveal: false });
      app.run('insert_picture', { data: native.toBase64(await forDocument(name, bytes)), desc: stem(name) });
    } else await app.openFile(f);
  }
};
globalThis.__app = app;
main();
