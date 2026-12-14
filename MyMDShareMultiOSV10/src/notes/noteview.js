// A note in a tab: the inline title, the properties, and the note in live preview, source mode
// (the Markdown editor) or the reading view. Saves by itself a moment after each change; a find /
// replace bar (Ctrl+F, Ctrl+H) works in all three modes.
import { MarkdownEditor } from '../editor/editor.js';
import { splitFrontmatter, parseYaml } from '../domain/frontmatter.js';
import { countWords, escapeHtml, renderMarkdown } from '../domain/markdown.js';
import { texToMathml } from '../domain/tex.js';
import { highlightCode } from '../domain/highlight.js';
import { htmlToMarkdown } from '../domain/htmltomd.js';
import { fuzzy } from '../domain/search.js';
import { basename, dirname, isImage, isNote, stem } from '../domain/paths.js';
import { embedHtml, hydrateMedia, renderNote, renderOptions, toggleTaskLine } from './render.js';
import { icon } from '../icons.js';
import { mdBarHtml, updateMdBarNav } from './mdbar.js';
import { applyInspect, inspectAt } from '../domain/inspect.js';
import { t } from '../i18n.js';

const SAVE_DELAY = 700;

export class NoteView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = 'note';
    this.path = state.path;
    this.mode = state.mode ?? app.settings().noteMode ?? 'live';
    this.text = '';
    this.saved = '';
    this.saveTimer = 0;
    this.find = { open: false, replace: false, query: '', replaceWith: '', matchCase: false, regex: false, index: -1, matches: [] };
    this.el = document.createElement('div');
    this.el.className = 'view note-view';
    this.el.innerHTML = `<div class="md-bar" role="toolbar" aria-label="${escapeHtml(t('mdbar.title'))}"></div><div class="find-bar" hidden></div><div class="note-body"></div>`;
    this.body = this.el.querySelector('.note-body');
    this.bar = this.el.querySelector('.md-bar');
    this.bindBar();
    this.editor = null;
    this.pendingState = state;
  }

  get session() { return this.app.session; }
  title() { return stem(this.path); }
  icon() { return 'note'; }
  get dirty() { return this.text !== this.saved; }

  async load() {
    this.text = (await this.session.read(this.path)) ?? '';
    this.saved = this.text;
    this.build();
    const s = this.pendingState;
    this.pendingState = null;
    if (s?.line != null) this.revealLine(s.line); else if (s?.scroll) this.restoreScroll(s.scroll);
    else this.caretToBody();
    if (s?.sub) this.revealSub(s.sub);
  }

  /** A note just opened: the caret goes to the first line outside a block (front matter, table …), so those show rendered. */
  caretToBody() {
    const e = this.editor;
    if (!e?.blocks) return;
    const line = e.blocks.states.findIndex((state) => state.region < 0);
    if (line > 0) e.setSelection({ line, ch: 0 }, undefined, { scroll: false });
  }

  // ───────────────────────── drawing

  build() {
    const scroll = this.scrollTop();
    this.body.innerHTML = '';
    this.editor?.destroy();
    this.editor = null;
    this.el.classList.toggle('is-reading', this.mode === 'reading');
    this.el.classList.toggle('is-source', this.mode === 'source');
    if (this.mode === 'reading') this.buildReading(); else this.buildEditor();
    this.drawBar();
    this.applyLook();
    this.renderDocLinks();
    this.restoreScroll(scroll);
  }

  /** Settings › Backlinks in document: the notes that link here, listed under the note's text. */
  renderDocLinks() {
    const s = this.app.settings();
    const host = this.mode === 'reading' ? this.body.querySelector('.reading-inner') : this.editor?.scroller;
    if (!host) return;
    let box = host.querySelector(':scope > .note-backlinks');
    if (!s.backlinksInDocument || s.plugins?.backlinks === false || !this.session) { box?.remove(); host.classList.remove('has-doc-links'); return; }
    if (!box) { box = document.createElement('section'); box.className = 'note-backlinks'; host.append(box); }
    host.classList.add('has-doc-links');
    const index = this.session.index;
    const linked = index.backlinks(this.path);
    const lineOf = (source, line) => (index.texts.get(source) ?? '').split('\n')[line] ?? '';
    const rows = linked.map((b) => `<div class="search-file"><div class="search-file-head">${icon('note')}<span class="search-file-name" data-open="${escapeHtml(b.source)}">${escapeHtml(stem(b.source))}</span><span class="count">${b.links.length}</span></div>
      ${b.links.slice(0, 10).map((l) => `<div class="search-hit" data-open="${escapeHtml(b.source)}" data-line="${l.line}">${escapeHtml(lineOf(b.source, l.line).trim().slice(0, 240))}</div>`).join('')}</div>`).join('');
    box.innerHTML = `<div class="note-backlinks-head">${icon('backlinks')}<span>${escapeHtml(t('backlinks.linked'))}</span><span class="count">${linked.length}</span></div>${rows || `<p class="panel-hint small">${escapeHtml(t('backlinks.none'))}</p>`}`;
  }

  applyLook() {
    const s = this.app.settings();
    const scroller = this.scroller();
    if (!scroller) return;
    scroller.classList.toggle('readable', s.readableLineLength);
    scroller.style.setProperty('--note-font-size', `${s.editorFontSize}px`);
    scroller.style.setProperty('--note-line-height', String(s.lineHeight));
    scroller.style.setProperty('--note-font', s.editorFontFamily ? `"${s.editorFontFamily}", var(--font-family)` : 'var(--font-family)');
    scroller.classList.toggle('show-indent-guides', s.showIndentGuides);
  }

  scroller() { return this.mode === 'reading' ? this.body.querySelector('.reading-scroller') : this.editor?.scroller; }
  scrollTop() { return this.scroller()?.scrollTop ?? 0; }
  restoreScroll(top) { const sc = this.scroller(); if (sc && top) requestAnimationFrame(() => { sc.scrollTop = top; }); }

  titleHtml() {
    if (!this.app.settings().showInlineTitle) return '';
    return `<div class="inline-title" contenteditable="true" spellcheck="false" data-inline-title title="${escapeHtml(t('note.renameTip'))}">${escapeHtml(stem(this.path))}</div>`;
  }

  bindTitle(container) {
    const title = container.querySelector('[data-inline-title]');
    if (!title) return;
    const commit = () => {
      const name = title.textContent.replace(/\n/g, ' ').trim();
      if (name && name !== stem(this.path)) this.app.renameFile(this.path, `${name}.md`).catch(() => { title.textContent = stem(this.path); });
      else title.textContent = stem(this.path);
    };
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); title.blur(); this.editor?.focus(); }
      if (e.key === 'Escape') { title.textContent = stem(this.path); title.blur(); }
    });
    title.addEventListener('blur', commit);
    title.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, ' ')); });
  }

  buildEditor() {
    const s = this.app.settings();
    const view = this;
    this.editor = new MarkdownEditor(this.body, this.editorHost(), {
      livePreview: this.mode === 'live',
      spellcheck: s.spellcheck,
      autoPair: s.autoPair,
      tabSize: s.tabSize,
      useTab: s.indentWithTabs,
      lineNumbers: s.showLineNumbers,
      readableWidth: s.readableLineLength,
      smartLists: s.smartLists,
      foldHeading: s.foldHeading,
      foldIndent: s.foldIndent,
      vim: s.vimMode,
    });
    const head = document.createElement('div');
    head.className = 'note-head';
    head.innerHTML = this.titleHtml();
    this.editor.scroller.prepend(head);
    this.bindTitle(head);
    this.editor.setValue(this.text);
    view.editor.scroller.addEventListener('scroll', () => this.app.viewScrolled?.(this), { passive: true });
  }

  buildReading() {
    const scroller = document.createElement('div');
    scroller.className = 'reading-scroller';
    scroller.innerHTML = `<div class="reading-inner">${this.titleHtml()}<div class="markdown-reading" data-reading></div></div>`;
    this.body.append(scroller);
    this.bindTitle(scroller);
    this.renderReading();
    scroller.addEventListener('click', (e) => this.onReadingClick(e));
    scroller.addEventListener('mouseover', (e) => {
      const link = e.target.closest?.('a.internal-link');
      if (link && link !== this.hovered) { this.hovered = link; this.app.hoverPreview(link.dataset.href, this.path, link, e); } else if (!link) this.hovered = null;
    });
    scroller.addEventListener('scroll', () => this.app.viewScrolled?.(this), { passive: true });
  }

  renderReading() {
    const host = this.body.querySelector('[data-reading]');
    if (!host) return;
    const s = this.app.settings();
    const { html, frontmatter } = renderNote(this.session, this.path, this.text, { strictLineBreaks: s.strictLineBreaks });
    const props = s.propertyDisplay === 'hidden' ? '' : propertiesHtml(frontmatter, this.session, this.path);
    host.innerHTML = props + html;
    hydrateMedia(this.session, host);
    this.foldReadingHeadings(host);
    if (this.find.open) this.runFind();
  }

  foldReadingHeadings(host) {
    for (const h of host.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const fold = h.querySelector('.heading-fold');
      if (!fold) continue;
      fold.title = t('note.foldHeading');
    }
  }

  onReadingClick(e) {
    const fold = e.target.closest('.heading-fold');
    if (fold) {
      const h = fold.closest('h1,h2,h3,h4,h5,h6');
      const level = Number(h.tagName[1]);
      const collapsed = h.classList.toggle('is-collapsed');
      let el = h.nextElementSibling;
      while (el && !(/^H[1-6]$/.test(el.tagName) && Number(el.tagName[1]) <= level)) { el.classList.toggle('fold-hidden', collapsed); el = el.nextElementSibling; }
      return;
    }
    const copy = e.target.closest('[data-copy-code]');
    if (copy) { this.app.copyText(copy.parentElement.querySelector('code')?.textContent ?? ''); return; }
    const box = e.target.closest('input.task-list-item-checkbox');
    if (box) {
      const line = Number(box.dataset.taskLine ?? box.closest('[data-line]')?.dataset.line);
      if (Number.isFinite(line)) this.setText(toggleTaskLine(this.text, line));
      return;
    }
    const tag = e.target.closest('a.tag');
    if (tag) { e.preventDefault(); this.app.searchTag(tag.dataset.tag ?? tag.textContent); return; }
    const link = e.target.closest('a.internal-link, .internal-embed[data-href]:not(.markdown-embed)');
    if (link && !e.target.closest('audio, video, iframe')) {
      e.preventDefault();
      this.app.openLink(link.dataset.href, this.path, { newLeaf: e.ctrlKey || e.metaKey || e.button === 1 });
      return;
    }
    const external = e.target.closest('a.external-link, a[href^="http"]');
    if (external) { e.preventDefault(); this.app.openExternal(external.getAttribute('href')); }
  }

  // ───────────────────────── the editor's host

  editorHost() {
    const view = this;
    const session = () => this.session;
    return {
      onChange: (editor) => view.changed(editor.value),
      onSelection: () => view.app.selectionChanged?.(view),
      onFocus: () => view.app.viewFocused?.(view),
      widgets: {
        math: (tex, display) => texToMathml(tex, display),
        embed: (inner) => {
          const [path, alias] = inner.split('|');
          const [p, sub] = path.split('#');
          return embedHtml(session(), view.path, { path: p, sub: sub ?? '', alias: alias ?? '' }) ?? `<span class="internal-embed is-unresolved">${escapeHtml(inner)}</span>`;
        },
        image: (src, alt) => {
          // ![alt|300](src) or ![alt|300x200](src): a size set by hand or with the mouse.
          const size = /^(.*?)\|(\d+)(?:x(\d+))?$/.exec(alt);
          const text = size ? size[1] : alt;
          const dims = size ? ` width="${size[2]}"${size[3] ? ` height="${size[3]}"` : ''}` : '';
          if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${dims} loading="lazy">`;
          let path = src;
          try { path = decodeURI(src); } catch { /* keep */ }
          const target = session().index.resolve(path, view.path);
          if (target && isImage(target)) return `<img data-vault-src="${escapeHtml(target)}" alt="${escapeHtml(text)}"${dims} loading="lazy">`;
          if (target) return embedHtml(session(), view.path, { path: target, sub: '', alias: '' }) ?? '';
          return `<span class="is-unresolved">${escapeHtml(text || src)}</span>`;
        },
        exists: (target) => !target || Boolean(session().index.resolve(target.split('#')[0], view.path)),
      },
      renderRegion: (kind, text) => view.regionHtml(kind, text),
      hydrate: (el) => hydrateMedia(session(), el),
      openLink: (href, e) => view.app.openLink(href, view.path, { newLeaf: e?.shiftKey || ((e?.ctrlKey || e?.metaKey) && e?.altKey) }),
      openTag: (tag) => view.app.searchTag(tag),
      hoverLink: (href, el, e) => { if (e.ctrlKey || e.metaKey) view.app.hoverPreview(href, view.path, el, e); },
      suggest: (kind, query, found) => view.suggest(kind, query, found),
      pasteFiles: (files) => view.app.saveAttachments(files, view.path),
      pasteHtml: (html) => (/<(p|h[1-6]|ul|ol|table|pre|blockquote|a|strong|em|b|i)\b/i.test(html) ? htmlToMarkdown(html) : null),
      linkFor: (path) => session().linkTo(path, view.path, { embed: !isNote(path) && isImage(path) }),
      onKey: (e) => view.onEditorKey(e),
      // Vim key bindings: the mode in the status bar, Ex commands (:w, :q, :e …) as the program's own.
      onVimMode: (mode, message) => view.app.vimMode?.(view, mode, message),
      vimCommand: (name, arg) => view.app.vimCommand?.(view, name, arg),
      t: (key, values) => t(key, values),
    };
  }

  regionHtml(kind, text) {
    const s = this.app.settings();
    if (kind === 'frontmatter') {
      if (s.propertyDisplay === 'source') return '';
      const { frontmatter } = splitFrontmatter(`${text}\n`);
      if (s.propertyDisplay === 'hidden') return `<div class="properties-collapsed">${icon('properties')}<span>${escapeHtml(t('properties.count', { count: Object.keys(frontmatter ?? {}).length }))}</span></div>`;
      return propertiesHtml(frontmatter ?? safeYaml(text), this.session, this.path, true);
    }
    const options = renderOptions(this.session, this.path, { strictLineBreaks: s.strictLineBreaks });
    return renderMarkdown(text, options).html;
  }

  onEditorKey(e) {
    this.app.editorKey?.(e, this);
  }

  // ───────────────────────── text changes and saving

  changed(text) {
    this.text = text;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY);
    this.app.noteEdited?.(this);
  }

  /** The whole text replaced from outside the editor (a task ticked in the reading view, a command). */
  setText(text, { save = true } = {}) {
    this.text = text;
    if (this.editor) this.editor.setValue(text, { keepHistory: true, selection: this.editor.getSelection() });
    else this.renderReading();
    if (save) { clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY); this.app.noteEdited?.(this); }
  }

  async save() {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    const text = this.text;
    try {
      await this.session.write(this.path, text);
      this.saved = text;
      this.app.noteSaved?.(this);
    } catch (error) {
      this.app.showError('error.save', error, this.path);
    }
  }

  /** The file changed on disk (another program, sync): reload when there is nothing unsaved here. */
  externalChange() {
    const text = this.session.text(this.path);
    if (text == null || text === this.text) return;
    if (this.dirty) return;
    this.text = text;
    this.saved = text;
    if (this.editor) this.editor.setValue(text, { selection: this.editor.getSelection() });
    else this.renderReading();
  }

  renamed(path) {
    this.path = path;
    const title = this.el.querySelector('[data-inline-title]');
    if (title && title.ownerDocument.activeElement !== title) title.textContent = stem(path);
  }

  // ───────────────────────── modes

  setMode(mode) {
    if (mode === this.mode) return;
    const line = this.topLine();
    if (this.editor) this.text = this.editor.value;
    this.mode = mode;
    this.build();
    if (line > 0) this.revealLine(line, { select: false });
    this.app.viewChanged?.(this);
  }

  toggleReading() { this.setMode(this.mode === 'reading' ? (this.app.settings().noteMode === 'reading' ? 'live' : this.lastEditMode ?? this.app.settings().noteMode) : (this.lastEditMode = this.mode, 'reading')); }
  toggleSource() { this.setMode(this.mode === 'source' ? 'live' : 'source'); }

  topLine() {
    if (this.editor) return this.editor.topLine();
    const sc = this.scroller();
    if (!sc) return 0;
    const top = sc.getBoundingClientRect().top;
    const el = [...sc.querySelectorAll('[data-line]')].find((n) => n.getBoundingClientRect().bottom > top);
    return el ? Number(el.dataset.line) : 0;
  }

  revealLine(line, { select = true } = {}) {
    if (this.editor) { this.editor.revealLine(line, 0, { select }); if (select) this.editor.focus(); return; }
    const sc = this.scroller();
    const els = [...(sc?.querySelectorAll('[data-line]') ?? [])];
    const el = els.filter((n) => Number(n.dataset.line) <= line).pop() ?? els[0];
    if (el) { el.scrollIntoView({ block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); }
  }

  /** "#Heading" or "#^block" of a link: scrolls there. */
  revealSub(sub) {
    const meta = this.session.index.meta.get(this.path);
    if (!meta || !sub) return;
    if (sub.startsWith('^')) {
      const block = meta.blocks?.find((b) => b.id === sub.slice(1));
      if (block) this.revealLine(block.line);
      return;
    }
    const want = sub.split('#').pop().trim().toLowerCase();
    const heading = meta.headings.find((h) => h.text.trim().toLowerCase() === want) ?? meta.headings.find((h) => h.text.toLowerCase().includes(want));
    if (heading) this.revealLine(heading.line);
  }

  focus() {
    if (this.editor) this.editor.focus();
    else this.scroller()?.focus?.();
  }

  state() {
    return { type: 'note', path: this.path, mode: this.mode, scroll: this.scrollTop(), line: this.editor ? this.editor.cursor().line : undefined };
  }

  /** Words and characters: the selection's when there is one, else the note's (without front matter). */
  counts() {
    const selected = this.editor?.selectedText() ?? '';
    const text = selected || splitFrontmatter(this.text).body;
    return { ...countWords(text), selection: Boolean(selected) };
  }

  // ───────────────────────── the inspector (right panel)

  /** What the caret is on: { elements } for the inspector pane, or { hint } when there is nothing to edit. */
  inspect() {
    if (!this.editor) return { hint: 'inspect.reading' };
    const at = this.editor.cursor();
    this.inspected = { at };
    return { elements: inspectAt(this.editor.lines, at), at, empty: 'inspect.emptyLine' };
  }

  /** Writes element `index` back with new field values (or runs one of its actions); the caret stays. */
  applyInspect(index, values, action = null) {
    const e = this.editor;
    if (!e) return false;
    const at = this.inspected?.at ?? e.cursor();
    const element = inspectAt(e.lines, at)[index];
    if (!element) return false;
    const change = applyInspect(e.lines, element, values, action);
    if (!change || e.textBetween(change.from, change.to) === change.text) return false;
    e.replaceRange(change.text, change.from, change.to, { select: 'none' });
    const line = Math.min(at.line, e.lines.length - 1);
    e.setSelection({ line, ch: Math.min(at.ch, (e.lines[line] ?? '').length) }, undefined, { scroll: false });
    this.inspected = { at: e.cursor() };
    return true;
  }

  // ───────────────────────── the Markdown bar

  /** Draws the bar for the current settings and mode (hidden in the reading view or when turned off). */
  drawBar() {
    const style = this.app.settings().markdownBar ?? 'full';
    const hidden = style === 'off' || this.mode === 'reading';
    this.bar.hidden = hidden;
    if (hidden) return;
    const key = `${style}|${this.app.language?.()}`;
    if (this.barKey !== key) { this.bar.innerHTML = mdBarHtml(this.app, style); this.barKey = key; this.bar.classList.toggle('icons-only', style === 'icons'); }
    this.updateBar();
    if (!this.barObserver && typeof ResizeObserver === 'function') {
      const win = this.el.ownerDocument.defaultView ?? window;
      this.barObserver = new win.ResizeObserver(() => updateMdBarNav(this.bar));
      this.barObserver.observe(this.bar);
    }
  }

  /** Moved to another window (workspace.js): the size watcher of that window. */
  adopted() {
    this.barObserver?.disconnect();
    this.barObserver = null;
    this.drawBar();
    this.editor?.watchDocument();
  }

  /** Enables the buttons whose commands can run, and "<" ">". */
  updateBar() {
    if (this.bar.hidden) return;
    for (const button of this.bar.querySelectorAll('[data-md]')) button.disabled = this.app.commandEnabled ? !this.app.commandEnabled(button.dataset.md) : false;
    updateMdBarNav(this.bar);
  }

  bindBar() {
    // Pressing a button keeps the focus and the selection in the note.
    this.bar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    this.bar.addEventListener('click', (e) => {
      const scroll = e.target.closest('[data-md-scroll]');
      const strip = this.bar.querySelector('.md-strip');
      if (scroll && strip) {
        strip.scrollBy({ left: Number(scroll.dataset.mdScroll) * Math.max(120, strip.clientWidth * 0.6), behavior: 'smooth' });
        setTimeout(() => updateMdBarNav(this.bar), 320);
        return;
      }
      const button = e.target.closest('[data-md]');
      if (!button || button.disabled) return;
      const rect = button.getBoundingClientRect();
      this.app.run(button.dataset.md, { anchor: this.app.anchorBelow?.(button) ?? { x: rect.left, y: rect.bottom }, view: this });
      this.editor?.focus();
    });
    this.bar.addEventListener('scroll', () => updateMdBarNav(this.bar), { capture: true, passive: true });
  }

  settingsChanged() {
    const s = this.app.settings();
    this.drawBar();
    if (this.editor) {
      this.editor.setOptions({ spellcheck: s.spellcheck, autoPair: s.autoPair, tabSize: s.tabSize, useTab: s.indentWithTabs, lineNumbers: s.showLineNumbers, readableWidth: s.readableLineLength, smartLists: s.smartLists, foldHeading: s.foldHeading, foldIndent: s.foldIndent, vim: s.vimMode });
    } else this.renderReading();
    const head = this.el.querySelector('.note-head, .reading-inner');
    const title = this.el.querySelector('[data-inline-title]');
    if (Boolean(title) !== s.showInlineTitle) this.build();
    else if (head) this.applyLook();
    this.renderDocLinks();
  }

  /** Other notes changed (an embed or a link target may look different now). */
  vaultChanged() {
    if (this.mode === 'reading') this.renderReading();
    else this.editor?.renderAll();
    this.renderDocLinks();
  }

  destroy() {
    this.barObserver?.disconnect();
    clearTimeout(this.saveTimer);
    if (this.dirty) this.save();
    this.editor?.destroy();
    this.el.remove();
  }

  // ───────────────────────── suggestions ([[ links, #tags, /commands)

  suggest(kind, query) {
    const session = this.session;
    if (kind === 'link') {
      const hash = query.indexOf('#');
      if (hash >= 0) {
        const target = query.slice(0, hash) ? session.index.resolve(query.slice(0, hash), this.path) : this.path;
        const meta = target && session.index.meta.get(target);
        if (!meta) return [];
        const sub = query.slice(hash + 1);
        const base = query.slice(0, hash);
        if (sub.startsWith('^')) {
          return (meta.blocks ?? []).filter((b) => b.id.includes(sub.slice(1))).slice(0, 30).map((b) => ({ label: `^${b.id}`, detail: t('suggest.line', { line: b.line + 1 }), insert: `${base}#^${b.id}`, icon: icon('embed') }));
        }
        return meta.headings.map((h) => ({ h, score: fuzzy(sub, h.text).score })).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score).slice(0, 30)
          .map(({ h }) => ({ label: h.text, detail: `H${h.level}`, insert: `${base}#${h.text}`, icon: icon('heading') }));
      }
      const pipe = query.indexOf('|');
      const q = pipe >= 0 ? query.slice(0, pipe) : query;
      const items = [];
      for (const path of session.index.allFiles) {
        const name = isNote(path) ? stem(path) : basename(path);
        const f = fuzzy(q, `${name} ${path}`);
        if (f.score >= 0) items.push({ path, name, score: f.score + (isNote(path) ? 5 : 0) });
        for (const alias of session.index.meta.get(path)?.aliases ?? []) {
          const fa = fuzzy(q, alias);
          if (fa.score >= 0 && q) items.push({ path, name: alias, alias: true, score: fa.score });
        }
      }
      items.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      const out = items.slice(0, 40).map((item) => {
        const link = session.linkPathFor(item.path, this.path, false).replace(/\.md$/, '');
        return { label: item.name, detail: item.alias ? `→ ${stem(item.path)}` : dirname(item.path), insert: item.alias ? `${link}|${item.name}` : link, icon: icon(isNote(item.path) ? 'note' : isImage(item.path) ? 'imageNote' : 'attach') };
      });
      if (q.trim() && !items.some((i) => i.name.toLowerCase() === q.trim().toLowerCase())) out.push({ label: q.trim(), detail: t('suggest.newNote'), insert: q.trim(), icon: icon('noteNew') });
      return out;
    }
    if (kind === 'tag') {
      const counts = session.index.tagCounts();
      return [...counts].map(([tag, count]) => ({ tag, count, score: fuzzy(query, tag).score })).filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score || b.count - a.count).slice(0, 30).map((x) => ({ label: `#${x.tag}`, detail: String(x.count), insert: x.tag, icon: icon('tagPane') }));
    }
    if (kind === 'command') return this.app.slashCommands(query, this);
    return [];
  }

  // ───────────────────────── find and replace

  openFind(replace = false) {
    this.find.open = true;
    this.find.replace = replace || (this.find.replace && this.mode !== 'reading');
    if (this.mode === 'reading') this.find.replace = false;
    const selected = this.editor?.selectedText() ?? String(globalThis.getSelection?.() ?? '');
    if (selected && !selected.includes('\n')) this.find.query = selected;
    this.drawFind();
    this.el.querySelector('[data-find-query]')?.select();
    this.runFind();
  }

  closeFind() {
    this.find.open = false;
    this.el.querySelector('.find-bar').hidden = true;
    this.editor?.clearHighlights();
    const paint = (this.el.ownerDocument.defaultView ?? window).CSS?.highlights;
    paint?.delete('md-find');
    paint?.delete('md-find-current');
    this.editor?.focus();
  }

  drawFind() {
    const bar = this.el.querySelector('.find-bar');
    bar.hidden = false;
    const f = this.find;
    const button = (id, glyph, key, extra = '') => `<button class="icon-button ${extra}" data-find="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
    bar.innerHTML = `<div class="find-row">${icon('search')}<input type="search" data-find-query value="${escapeHtml(f.query)}" placeholder="${escapeHtml(t('find.placeholder'))}" aria-label="${escapeHtml(t('find.placeholder'))}">
        <span class="find-count" data-find-count></span>
        ${button('case', 'fontCase', 'find.matchCase', f.matchCase ? 'active' : '')}${button('regex', 'regex', 'find.regex', f.regex ? 'active' : '')}
        ${button('prev', 'arrowUp', 'find.prev')}${button('next', 'arrowDown', 'find.next')}
        ${this.mode === 'reading' ? '' : button('toggleReplace', 'replace', 'find.toggleReplace', f.replace ? 'active' : '')}
        ${button('close', 'close', 'find.close')}</div>
      ${f.replace ? `<div class="find-row">${icon('replace')}<input type="text" data-find-replace value="${escapeHtml(f.replaceWith)}" placeholder="${escapeHtml(t('find.replacePlaceholder'))}" aria-label="${escapeHtml(t('find.replacePlaceholder'))}">
        <button class="button small" data-find="replaceOne" title="${escapeHtml(t('find.replace'))}">${icon('replace')}<span>${escapeHtml(t('find.replace'))}</span></button>
        <button class="button small" data-find="replaceAll" title="${escapeHtml(t('find.replaceAll'))}">${icon('replaceAll')}<span>${escapeHtml(t('find.replaceAll'))}</span></button></div>` : ''}`;
    if (!bar.dataset.bound) {
      bar.dataset.bound = '1';
      bar.addEventListener('input', (e) => {
        if (e.target.matches('[data-find-query]')) { this.find.query = e.target.value; this.find.index = -1; this.runFind(); }
        if (e.target.matches('[data-find-replace]')) this.find.replaceWith = e.target.value;
      });
      bar.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (e.target.matches('[data-find-replace]')) this.replaceOne(); else this.stepFind(e.shiftKey ? -1 : 1); }
        if (e.key === 'Escape') { e.preventDefault(); this.closeFind(); }
      });
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-find]');
        if (!b) return;
        const a = b.dataset.find;
        if (a === 'close') this.closeFind();
        else if (a === 'next' || a === 'prev') this.stepFind(a === 'next' ? 1 : -1);
        else if (a === 'case') { this.find.matchCase = !this.find.matchCase; this.drawFind(); this.runFind(); }
        else if (a === 'regex') { this.find.regex = !this.find.regex; this.drawFind(); this.runFind(); }
        else if (a === 'toggleReplace') { this.find.replace = !this.find.replace; this.drawFind(); }
        else if (a === 'replaceOne') this.replaceOne();
        else if (a === 'replaceAll') this.replaceAll();
      });
    }
  }

  runFind() {
    const f = this.find;
    if (!f.open) return;
    if (this.editor) {
      try { f.matches = f.query ? this.editor.findAll(f.query, { regex: f.regex, matchCase: f.matchCase }) : []; } catch { f.matches = []; }
      if (f.index >= f.matches.length) f.index = f.matches.length - 1;
      this.editor.highlightMatches(f.matches, f.index);
    } else f.matches = this.findInReading();
    const count = this.el.querySelector('[data-find-count]');
    if (count) count.textContent = f.query ? (f.matches.length ? `${Math.max(0, f.index) + 1} / ${f.matches.length}` : t('find.none')) : '';
  }

  findInReading() {
    const f = this.find;
    const host = this.body.querySelector('[data-reading]');
    (this.el.ownerDocument.defaultView ?? window).CSS?.highlights?.delete('md-find');
    if (!host || !f.query || !globalThis.Highlight) return [];
    let re;
    try { re = new RegExp(f.regex ? f.query : f.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f.matchCase ? 'g' : 'gi'); } catch { return []; }
    const ranges = [];
    const doc = host.ownerDocument;
    const win = doc.defaultView ?? window;
    const walker = doc.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(node.data)) && m[0]) { const r = doc.createRange(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length); ranges.push(r); }
    }
    win.CSS?.highlights?.set('md-find', new win.Highlight(...ranges));
    return ranges;
  }

  stepFind(direction) {
    const f = this.find;
    if (!f.matches.length) return;
    f.index = (f.index + direction + f.matches.length) % f.matches.length;
    const m = f.matches[f.index];
    if (this.editor) { this.editor.setSelection(m.from, m.to); this.editor.highlightMatches(f.matches, f.index); } else if (m instanceof Range) {
      m.startContainer.parentElement?.scrollIntoView({ block: 'center' });
      const win = this.el.ownerDocument.defaultView ?? window;
      win.CSS?.highlights?.set('md-find-current', new win.Highlight(m));
    }
    const count = this.el.querySelector('[data-find-count]');
    if (count) count.textContent = `${f.index + 1} / ${f.matches.length}`;
  }

  replaceOne() {
    const f = this.find;
    if (!this.editor || !f.matches.length) return;
    if (f.index < 0) f.index = 0;
    const m = f.matches[f.index];
    this.editor.replaceRange(this.replacement(this.editor.textBetween(m.from, m.to)), m.from, m.to);
    f.index -= 1;
    this.runFind();
    this.stepFind(1);
  }

  replaceAll() {
    const f = this.find;
    if (!this.editor || !f.matches.length) return;
    const count = f.matches.length;
    for (const m of [...f.matches].reverse()) {
      this.editor.replaceRange(this.replacement(this.editor.textBetween(m.from, m.to)), m.from, m.to, { merge: true });
    }
    this.runFind();
    this.app.notify('success', t('find.replaced', { count }));
  }

  replacement(found) {
    const f = this.find;
    if (!f.regex) return f.replaceWith;
    try { return found.replace(new RegExp(f.query, f.matchCase ? '' : 'i'), f.replaceWith); } catch { return f.replaceWith; }
  }
}

const safeYaml = (text) => { try { return parseYaml(text.replace(/^---\n|\n---\s*$/g, '')); } catch { return {}; } };

/** The properties of a note as a table (reading view, live preview); values link and tag like the note. */
export function propertiesHtml(frontmatter, session, from, editable = false) {
  const entries = Object.entries(frontmatter ?? {});
  if (!entries.length) return '';
  const value = (key, v) => {
    if (Array.isArray(v)) return `<span class="prop-list">${v.map((x) => `<span class="prop-pill">${value(key, x)}</span>`).join('')}</span>`;
    if (v === true || v === false) return `<input type="checkbox" disabled ${v ? 'checked' : ''}>`;
    if (v == null) return '<span class="muted">—</span>';
    const text = String(v);
    if (/^(tags?)$/i.test(key)) return `<a class="tag" data-tag="${escapeHtml(text.replace(/^#/, ''))}" href="#">#${escapeHtml(text.replace(/^#/, ''))}</a>`;
    const wiki = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(text);
    if (wiki) {
      const target = session.index.resolve(wiki[1].split('#')[0], from);
      return `<a class="internal-link${target ? '' : ' is-unresolved'}" data-href="${escapeHtml(wiki[1])}" href="#">${escapeHtml(wiki[2] ?? wiki[1])}</a>`;
    }
    if (/^https?:\/\//.test(text)) return `<a class="external-link" href="${escapeHtml(text)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;
    return escapeHtml(text);
  };
  return `<div class="metadata-container${editable ? ' in-editor' : ''}"><div class="metadata-title">${icon('properties')}<span>${escapeHtml(t('properties.title'))}</span></div>
    <table class="metadata-properties">${entries.map(([k, v]) => `<tr><th>${icon(propertyIcon(k, v))}<span>${escapeHtml(k)}</span></th><td>${value(k, v)}</td></tr>`).join('')}</table></div>`;
}

export function propertyIcon(key, v) {
  if (/^tags?$/i.test(key)) return 'tagPane';
  if (/^aliases?$/i.test(key)) return 'mention';
  if (Array.isArray(v)) return 'bulleted';
  if (typeof v === 'boolean') return 'checklist';
  if (typeof v === 'number') return 'numbered';
  if (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? ''))) return 'daily';
  return 'properties';
}
