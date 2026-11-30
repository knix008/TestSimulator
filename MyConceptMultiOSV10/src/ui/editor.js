// The page editor: a page's cover, icon, title, properties (database rows) and its blocks, edited in
// place as Notion does — one contenteditable per text block, "/" commands, "@" mentions, Markdown
// shortcuts, drag handles, block selection, columns, tables, media, databases (src/ui/dbview.js).
//
// Every change goes through the workspace (ws.change / editBlocks): typing changes the model without a
// redraw (`own`), anything structural redraws the page and then puts the caret where `focusAfter` says.
import { BLOCK_TYPES, canHaveChildren, cloneBlocks, createBlock, findBlock, headings, isTextType, isToggleType, turnInto, visibleOrder, walk } from '../domain/blocks.js';
import { highlightCode } from '../domain/codehl.js';
import { texToMathml } from '../domain/math.js';
import { htmlToBlocks, markdownToBlocks, pageToMarkdown } from '../domain/markdown.js';
import { escapeHtml, fromPlain, isEmptyRich, plainText, sanitizeInline } from '../domain/richtext.js';
import { icon } from '../icons.js';
import { coverHtml, pageIconHtml, renderBlock, renderBlocks, renderRich } from './blocks-render.js';
import { caretAtX, caretOnEdgeLine, caretRect, caretToEnd, getSelectionOffsets, isCaretAtEnd, isCaretAtStart, lengthOf, setCaret, splitHtml, textBeforeCaret } from './caret.js';
import { closeAllPopovers, inPopover, popoverOpen, topPopover } from './popover.js';
import * as Menus from './editor-menus.js';
import { DatabaseView, RowProperties } from './dbview.js';
import { acceptSuggestion, recordSuggestion, rejectSuggestion } from '../domain/collab.js';

/** Runs `run()` on a page; with an `author`, every block it adds or changes is recorded as their suggestion. */
function withSuggestions(page, author, run) {
  if (!author) return run();
  const snap = (b) => JSON.stringify({ type: b.type, text: b.text, props: b.props });
  const before = new Map();
  walk(page.blocks, (b) => { before.set(b.id, snap(b)); });
  const result = run();
  walk(page.blocks, (b) => {
    const old = before.get(b.id);
    if (old == null) recordSuggestion(page, b.id, 'add', null, author);
    else if (old !== snap(b)) recordSuggestion(page, b.id, 'edit', old, author);
  });
  return result;
}

const esc = escapeHtml;
const BLOCK_CLIP = 'application/x-myconcept-blocks';

/** Markdown typed at the start of a line, then a space. */
const LINE_SHORTCUTS = { '#': 'h1', '##': 'h2', '###': 'h3', '-': 'bulleted', '*': 'bulleted', '+': 'bulleted', '[]': 'todo', '[ ]': 'todo', '[x]': 'todo', '>': 'toggle', '"': 'quote', '“': 'quote', '>#': 'toggleH1', '>##': 'toggleH2', '>###': 'toggleH3', '$$': 'equation' };
/** Ctrl+Alt+<digit>: turn into. */
const DIGIT_TYPES = { 0: 'text', 1: 'h1', 2: 'h2', 3: 'h3', 4: 'todo', 5: 'bulleted', 6: 'numbered', 7: 'toggle', 8: 'code', 9: 'page' };

export class PageEditor {
  constructor(app, host, pageId, { peek = false } = {}) {
    this.app = app;
    this.host = host;
    this.hostPageId = pageId;
    this.syncedSources = new Set();
    this.peek = peek;
    this.selection = new Set();
    this.dbViews = new Map();
    this.fullDb = null;
    this.rowProps = null;
    this.own = 0;
    this.focusAfter = null;
    this.destroyed = false;
    this.slash = null;
    this.host.classList.add('page-editor');
    this.host.tabIndex = -1;
    this.bind();
  }

  get ws() { return this.app.ws; }
  get page() { return this.ws.page(this.pageId); }
  get t() { return this.app.t; }
  /**
   * The page being edited: the open page — or, while the caret (or the event being handled) is inside a
   * synced copy, the page that holds the original synced block, so edits there change it everywhere.
   */
  get pageId() { return (!this.rendering && this.syncedPageOf(this.eventTarget ?? document.activeElement)) || this.hostPageId; }
  set pageId(id) { this.hostPageId = id; }
  syncedPageOf(el) { const box = el?.closest?.('[data-synced-page]'); return box && this.host.contains(box) ? box.dataset.syncedPage : null; }
  /** Suggesting: edits are applied but recorded, for someone with edit access to accept or reject. */
  get suggesting() { return Boolean(this.app.suggestMode?.(this.pageId)); }
  get editable() {
    const page = this.page;
    if (!page || page.locked || this.ws.isDeleted(this.pageId)) return false;
    // Members who may only view or comment cannot change the page (commenters can suggest).
    if (this.app.canEdit?.(this.pageId) === false) return Boolean(this.suggesting && this.app.canComment?.(this.pageId));
    return true;
  }

  ctx() {
    return { ws: this.ws, page: this.page, t: this.app.t, lang: this.app.lang(), settings: this.app.settings, editable: this.editable, selection: this.selection, aiRunning: this.app.ai?.running, canEdit: (id) => this.app.canEdit?.(id) !== false && !this.ws.page(id)?.locked, suggesting: this.suggesting, now: Date.now() };
  }

  // ───────────────────────── rendering

  render() {
    this.rendering = true;
    try { this.renderNow(); } finally { this.rendering = false; }
    this.syncedSources = new Set([...this.host.querySelectorAll('[data-synced-page]')].map((el) => el.dataset.syncedPage));
  }

  renderNow() {
    const page = this.page;
    if (!page) { this.host.innerHTML = `<div class="page-missing">${icon('pageEmpty')}<p>${esc(this.t('editor.missing'))}</p></div>`; return; }
    const scroller = this.host.querySelector('.page-scroller');
    const scroll = scroller?.scrollTop ?? 0;
    const focus = this.focusAfter ?? this.currentFocus();
    this.focusAfter = null;
    const ctx = this.ctx();
    const deleted = this.ws.isDeleted(page.id);
    const font = page.font && page.font !== 'default' ? ` font-${page.font}` : '';
    const isFullDb = Boolean(page.database && !page.database.inline);
    const frameClass = `page-frame${page.fullWidth || isFullDb ? ' full-width' : ''}${page.smallText ? ' small-text' : ''}${font}${isFullDb ? ' db-page' : ''}`;
    this.host.innerHTML = `
      ${deleted ? `<div class="page-banner trash">${icon('trashPage')}<span>${esc(this.t('editor.inTrash'))}</span><button class="button small" data-act="restore-page">${icon('restore')}<span>${esc(this.t('editor.restore'))}</span></button><button class="button small danger" data-act="destroy-page">${icon('deleteForever')}<span>${esc(this.t('editor.deleteForever'))}</span></button></div>` : ''}
      ${page.locked && !deleted ? `<div class="page-banner lock">${icon('lockOn')}<span>${esc(this.t('editor.locked'))}</span><button class="button small" data-act="unlock">${icon('lockOff')}<span>${esc(this.t('editor.unlock'))}</span></button></div>` : ''}
      <div class="page-scroller">
        ${coverHtml(page, ctx)}
        <div class="${frameClass}">
          <div class="page-header${page.cover ? ' has-cover' : ''}${page.icon ? ' has-icon' : ''}">${this.headerHtml(page, ctx)}</div>
          ${!isFullDb && page.customize?.toc === 'sticky' ? this.stickyTocHtml(page) : ''}
          ${isFullDb ? '<div class="full-db-host"></div>' : `<div class="page-blocks" data-blocks>${renderBlocks(page.blocks, ctx)}</div>${!page.blocks.length && ctx.editable ? `<div class="page-empty" data-act="tail">${icon('pageText')}<span>${esc(this.t('editor.emptyPage'))}</span></div>` : ''}<div class="page-tail" data-act="tail" title="${esc(this.t('editor.tip.tail'))}"></div>`}
        </div>
      </div>`;
    this.mountViews();
    const scrollerNow = this.host.querySelector('.page-scroller');
    scrollerNow.scrollTop = scroll;
    if (focus) this.applyFocus(focus);
  }

  headerHtml(page, ctx) {
    const t = this.t;
    // Suggesting changes blocks only (the title, icon and cover stay as they are).
    const editable = ctx.editable && !ctx.suggesting;
    const iconHtml = page.icon ? `<button class="page-icon-big" data-act="icon" ${editable ? '' : 'disabled'} title="${esc(t('editor.tip.icon'))}">${/^(file:|https?:|data:)/.test(page.icon) ? `<img src="${esc(this.ws.fileUrl(page.icon))}" alt="">` : esc(page.icon)}</button>` : '';
    const controls = editable ? `<div class="page-controls">
      ${page.icon ? '' : `<button class="page-ctl" data-act="add-icon">${icon('iconAdd')}<span>${esc(t('editor.addIcon'))}</span></button>`}
      ${page.cover ? '' : `<button class="page-ctl" data-act="add-cover">${icon('coverAdd')}<span>${esc(t('editor.addCover'))}</span></button>`}
      ${this.app.settings.showComments ? `<button class="page-ctl" data-act="add-page-comment">${icon('commentAdd')}<span>${esc(t('editor.addComment'))}</span></button>` : ''}
    </div>` : '';
    const isRow = page.parent?.type === 'database';
    const custom = page.customize ?? {};
    const backlinkMode = custom.backlinks ?? (this.app.settings.showBacklinks ? 'popover' : 'off');
    const backlinks = backlinkMode !== 'off' ? this.ws.backlinks(page.id) : [];
    const comments = custom.comments === 'off' ? [] : (page.comments ?? []).filter((c) => !c.blockId && !c.resolved);
    return `${iconHtml}${controls}
      <h1 class="page-title${page.title ? '' : ' is-empty'}" data-field="title" contenteditable="${editable ? 'plaintext-only' : 'false'}" spellcheck="${this.app.settings.spellcheck}" data-placeholder="${esc(t('common.untitled'))}">${esc(page.title ?? '')}</h1>
      ${isRow ? '<div class="row-props-host"></div>' : ''}
      ${backlinks.length && backlinkMode === 'popover' ? `<button class="page-backlinks" data-act="backlinks">${icon('backlinks')}<span>${esc(t('editor.backlinks', { count: backlinks.length }))}</span></button>` : ''}
      ${backlinks.length && backlinkMode === 'show' ? `<div class="page-backlinks-list">${icon('backlinks')}<span>${esc(t('editor.backlinks', { count: backlinks.length }))}</span>${backlinks.map(({ page: p }) => `<button class="page-backlink" data-act="open-page" data-page="${p.id}">${pageIconHtml(p, ctx, 'crumb-icon')}<span>${esc(this.ws.title(p.id, t('common.untitled')))}</span></button>`).join('')}</div>` : ''}
      ${(comments.length || this.pageCommentOpen) && custom.comments !== 'off' ? `<div class="page-comments">${Menus.commentsListHtml(this, null)}</div>` : ''}`;
  }

  /** Customize › Table of contents: an outline that stays beside the page while it scrolls. */
  stickyTocHtml(page) {
    const items = headings(page.blocks);
    if (!items.length) return '';
    return `<nav class="sticky-toc" contenteditable="false" aria-label="${esc(this.t('customize.toc'))}">${items.map((h) => `<a class="toc-item level-${h.level}" data-act="toc" data-target="${h.id}" tabindex="-1">${esc(h.text || this.t('editor.ph.h1'))}</a>`).join('')}</nav>`;
  }

  /** Database views (inline blocks, linked views, the full-page database) and row properties keep their instances across redraws. */
  mountViews() {
    const page = this.page;
    const alive = new Set();
    for (const mount of this.host.querySelectorAll('.db-mount[data-block]')) {
      const blockId = mount.dataset.block;
      const at = findBlock(page.blocks, blockId);
      if (!at) continue;
      const dbId = at.block.props?.pageId;
      const key = `${blockId}:${dbId}`;
      alive.add(key);
      let entry = this.dbViews.get(key);
      if (!entry) {
        const el = document.createElement('div');
        el.className = 'db-host';
        const options = at.block.type === 'linkedDb' ? { dbId, blockRef: { pageId: page.id, blockId }, full: false } : { dbId, full: false };
        if (!this.ws.page(dbId)) { mount.innerHTML = `<div class="db-missing">${icon('dbTable')}<span>${esc(this.t('editor.dbMissing'))}</span></div>`; continue; }
        entry = { el, view: new DatabaseView(this.app, el, options) };
        this.dbViews.set(key, entry);
        mount.append(el);
        entry.view.render();
      } else {
        mount.append(entry.el);
        entry.view.update();
      }
    }
    for (const [key, entry] of this.dbViews) if (!alive.has(key)) { entry.view.destroy(); this.dbViews.delete(key); }
    const full = this.host.querySelector('.full-db-host');
    if (full) {
      if (!this.fullDb) {
        const el = document.createElement('div');
        el.className = 'db-host full';
        this.fullDb = { el, view: new DatabaseView(this.app, el, { dbId: page.id, full: true }) };
        full.append(el);
        this.fullDb.view.render();
      } else { full.append(this.fullDb.el); this.fullDb.view.update(); }
    } else if (this.fullDb) { this.fullDb.view.destroy(); this.fullDb = null; }
    const rowHost = this.host.querySelector('.row-props-host');
    if (rowHost) {
      if (!this.rowProps) {
        const el = document.createElement('div');
        el.className = 'row-props';
        this.rowProps = { el, view: new RowProperties(this.app, el, page.id) };
        rowHost.append(el);
        this.rowProps.view.render();
      } else { rowHost.append(this.rowProps.el); this.rowProps.view.update(); }
    } else if (this.rowProps) { this.rowProps.view.destroy(); this.rowProps = null; }
  }

  /** After a change somewhere: redraw (not while our own typing is being stored). */
  update(event = null) {
    if (this.destroyed) return;
    if (this.own) { this.refreshDependents(); return; }
    // A database view being edited redraws itself; the page redraws only when its own blocks changed.
    if (event?.pages && !event.pages.includes(this.hostPageId) && !event.pages.some((id) => this.syncedSources.has(id)) && event.type === 'change') {
      for (const entry of this.dbViews.values()) entry.view.update();
      this.fullDb?.view.update();
      this.rowProps?.view.update();
      this.refreshMentions();
      return;
    }
    this.render();
  }

  /** Parts that depend on text being typed: table of contents, numbering. */
  refreshDependents() {
    const page = this.page;
    if (!page) return;
    const ctx = this.ctx();
    for (const toc of this.host.querySelectorAll('.blk-toc')) {
      const at = findBlock(page.blocks, toc.dataset.id);
      if (at) toc.outerHTML = renderBlock(at.block, ctx, Number(toc.dataset.depth) || 0);
    }
  }

  /** Page mentions show the current titles of other pages. */
  refreshMentions() {
    for (const el of this.host.querySelectorAll('.mention-page[data-page]')) {
      const id = el.dataset.page;
      const title = this.ws.page(id) ? this.ws.title(id, this.t('common.untitled')) : this.t('editor.deletedPage');
      const t = el.querySelector('.mention-title');
      if (t && t.textContent !== title) t.textContent = title;
    }
    for (const el of this.host.querySelectorAll('.page-link[data-page]')) {
      const t = el.querySelector('.page-link-title');
      const title = this.ws.page(el.dataset.page) ? this.ws.title(el.dataset.page, this.t('common.untitled')) : this.t('editor.deletedPage');
      if (t && t.textContent !== title) t.textContent = title;
    }
  }

  destroy() {
    this.destroyed = true;
    for (const entry of this.dbViews.values()) entry.view.destroy();
    this.dbViews.clear();
    this.fullDb?.view.destroy();
    this.rowProps?.view.destroy();
    this.host.innerHTML = '';
    this.abort?.abort();
  }

  // ───────────────────────── focus

  /** Where the caret is now (block, field, offset), to put it back after a redraw. */
  currentFocus() {
    const active = document.activeElement;
    if (!active || !this.host.contains(active)) return null;
    if (active.dataset.field === 'title') return { title: true, offset: active.selectionStart ?? getSelectionOffsets(active)?.start ?? 0 };
    const blockEl = active.closest('.block');
    if (!blockEl) return null;
    const field = active.dataset.field ?? (active.dataset.cell ? 'cell' : null);
    if (!field) return null;
    const at = field === 'code' ? { start: active.selectionStart, end: active.selectionEnd } : getSelectionOffsets(active);
    return { blockId: blockEl.dataset.id, field, cell: active.dataset.cell ?? null, offset: at?.start ?? 0, end: at?.end ?? at?.start ?? 0 };
  }

  fieldOf(blockId, field = 'text', cell = null) {
    const block = this.host.querySelector(`.block[data-id="${CSS.escape(blockId)}"]`);
    if (!block) return null;
    if (cell) return block.querySelector(`[data-cell="${CSS.escape(cell)}"]`);
    const own = [...block.querySelectorAll(`[data-field="${field}"]`)].find((el) => el.closest('.block') === block);
    return own ?? null;
  }

  applyFocus(focus) {
    if (!focus) return;
    if (focus.title) {
      const title = this.host.querySelector('.page-title');
      if (!title) return;
      title.focus();
      setCaret(title, focus.offset === 'end' ? lengthOf(title) : Math.min(focus.offset ?? 0, lengthOf(title)));
      return;
    }
    const el = this.fieldOf(focus.blockId, focus.field ?? 'text', focus.cell);
    if (!el) {
      if (focus.select) this.selectBlocks([focus.blockId]);
      return;
    }
    if (focus.select) { this.selectBlocks([focus.blockId]); return; }
    el.focus({ preventScroll: true });
    if (el.tagName === 'TEXTAREA') {
      const at = focus.offset === 'end' ? el.value.length : Math.min(el.value.length, focus.offset ?? 0);
      el.setSelectionRange(at, focus.end === 'end' ? el.value.length : Math.max(at, Math.min(el.value.length, focus.end ?? at)));
    } else {
      const length = lengthOf(el);
      const start = focus.offset === 'end' ? length : Math.min(length, focus.offset ?? 0);
      const end = focus.end === 'end' ? length : focus.end != null ? Math.min(length, Math.max(start, focus.end)) : start;
      setCaret(el, start, end);
    }
    el.closest('.block')?.scrollIntoView({ block: 'nearest' });
  }

  focusBlock(blockId, offset = 'end') {
    this.applyFocus({ blockId, field: 'text', offset });
  }

  focusTitle() {
    this.applyFocus({ title: true, offset: 'end' });
  }

  scrollToBlock(blockId) {
    const el = this.host.querySelector(`.block[data-id="${CSS.escape(blockId)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  }

  // ───────────────────────── model edits

  find(blockId) { return findBlock(this.page?.blocks ?? [], blockId); }

  /** A structural edit: fn(page) inside one undoable step; then the page redraws with `focus`. */
  edit(label, fn, focus = undefined, options = {}) {
    if (!this.editable) return undefined;
    if (focus !== undefined) this.focusAfter = focus;
    if (this.suggesting) return this.ws.editBlocks(this.pageId, label, (page) => withSuggestions(page, this.ws.me, () => fn(page)), { ...options, kind: 'suggest' });
    return this.ws.editBlocks(this.pageId, label, fn, options);
  }

  /** Typing: stores the field's text without redrawing. */
  storeField(el) {
    const blockEl = el.closest('.block');
    if (!blockEl) return;
    const blockId = blockEl.dataset.id;
    const field = el.dataset.field ?? 'text';
    let value;
    if (field === 'code') value = el.value;
    else value = sanitizeInline(el.innerHTML);
    el.classList.toggle('is-empty', field === 'code' ? !value : isEmptyRich(value));
    this.own++;
    const suggesting = this.suggesting;
    try {
      this.ws.editBlocks(this.pageId, 'op.typing', (page) => withSuggestions(page, suggesting ? this.ws.me : null, () => {
        const at = findBlock(page.blocks, blockId);
        if (!at) return;
        if (field === 'text') at.block.text = value;
        else if (field === 'code') at.block.text = value;
        else if (field === 'caption') at.block.props.caption = value;
        else if (el.dataset.cell) {
          const [r, c] = el.dataset.cell.split(',').map(Number);
          const rows = at.block.props.rows;
          if (rows?.[r]) rows[r][c] = value;
        }
      }), { merge: `type:${blockId}:${field}:${el.dataset.cell ?? ''}`, kind: suggesting ? 'suggest' : 'edit' });
    } finally { this.own--; }
  }

  storeTitle(el) {
    const title = el.textContent.replace(/[\r\n]+/g, ' ');
    el.classList.toggle('is-empty', !title);
    this.own++;
    try { this.ws.updatePage(this.pageId, { title }, { label: 'op.rename', merge: `title:${this.pageId}` }); } finally { this.own--; }
  }

  insertAfter(refId, block, { focus = 'start', inside = false } = {}) {
    this.edit('op.addBlock', (page) => {
      if (!refId) { page.blocks.push(block); return; }
      const at = findBlock(page.blocks, refId);
      if (!at) { page.blocks.push(block); return; }
      // An open toggle with children (or an open empty toggle) takes the new line inside.
      if (inside) { (at.block.children ??= []).unshift(block); return; }
      at.list.splice(at.index + 1, 0, block);
    }, focus ? { blockId: block.id, field: block.type === 'code' ? 'code' : 'text', offset: focus === 'end' ? 'end' : 0 } : null);
    return block;
  }

  setProps(blockId, patch, label = 'op.editBlock') {
    this.edit(label, (page) => {
      const at = findBlock(page.blocks, blockId);
      if (!at) return;
      for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete at.block.props[k]; else at.block.props[k] = v; }
    }, null);
  }

  turnBlocks(ids, type, { focus = true } = {}) {
    if (type === 'page') return this.turnIntoPage(ids[0]);
    const first = ids[0];
    this.edit('op.turnInto', (page) => {
      for (const id of ids) {
        const at = findBlock(page.blocks, id);
        if (!at || !(isTextType(at.block.type) || at.block.type === 'code')) continue;
        const { moved } = turnInto(at.block, type);
        if (moved.length) at.list.splice(at.index + 1, 0, ...moved);
      }
    }, focus ? { blockId: first, field: type === 'code' ? 'code' : 'text', offset: 'end' } : null);
    return undefined;
  }

  /** Turn into › Page: the block's text becomes a sub-page title, its children the sub-page's blocks. */
  turnIntoPage(blockId) {
    const at = this.find(blockId);
    if (!at) return;
    this.ws.change('op.turnInto', () => {
      const page = this.ws.touch(this.pageId);
      const here = findBlock(page.blocks, blockId);
      const sub = this.ws.createPage({ parent: { type: 'page', id: this.pageId }, title: plainText(here.block.text), blocks: here.block.children ?? [], afterBlockId: blockId });
      const again = findBlock(page.blocks, blockId);
      if (again) again.list.splice(again.index, 1);
      return sub;
    });
  }

  deleteBlocks(ids, { focusPrevious = true } = {}) {
    // Suggesting: the blocks are marked for deletion, not removed.
    if (this.suggesting) {
      this.edit('op.deleteBlock', (page) => { for (const id of ids) { const at = findBlock(page.blocks, id); if (at) { at.block.props.suggestDelete = true; recordSuggestion(page, id, 'delete', JSON.stringify({ type: at.block.type, text: at.block.text, props: at.block.props }), this.ws.me); } } }, null);
      this.selection.clear();
      return;
    }
    const order = visibleOrder(this.page.blocks);
    const firstIndex = Math.min(...ids.map((id) => order.findIndex((b) => b.id === id)).filter((i) => i >= 0));
    const previous = order.slice(0, firstIndex).reverse().find((b) => !ids.includes(b.id) && isTextType(b.type));
    // Pages and databases inside go to the trash with the block.
    const pages = [];
    for (const id of ids) {
      const at = this.find(id);
      if (!at) continue;
      walk([at.block], (b) => { if ((b.type === 'page' || b.type === 'database') && b.props?.pageId) pages.push(b.props.pageId); });
    }
    this.ws.change('op.deleteBlock', () => {
      for (const pid of pages) this.ws.deletePage(pid);
      const page = this.ws.touch(this.pageId);
      for (const id of ids) { const at = findBlock(page.blocks, id); if (at) at.list.splice(at.index, 1); }
      if (!page.blocks.length) page.blocks.push(createBlock('text'));
    });
    this.selection.clear();
    this.focusAfter = focusPrevious && previous ? { blockId: previous.id, field: 'text', offset: 'end' } : null;
    this.render();
  }

  duplicateBlocks(ids) {
    let lastId = null;
    this.edit('op.duplicate', (page) => {
      for (const id of [...ids].reverse()) {
        const at = findBlock(page.blocks, id);
        if (!at) continue;
        const [copy] = cloneBlocks([at.block]);
        // A sub-page block duplicates its page.
        if ((copy.type === 'page' || copy.type === 'database') && copy.props.pageId) {
          const dup = this.ws.duplicatePage(copy.props.pageId);
          // duplicatePage placed its own block after the original; drop ours.
          void dup;
          continue;
        }
        at.list.splice(at.index + 1, 0, copy);
        lastId ??= copy.id;
      }
    }, null);
    if (lastId) this.selectBlocks([lastId]);
  }

  /** Tab: becomes the last child of the block above (when that one can hold children). */
  indentBlocks(ids) {
    const focus = this.currentFocus();
    this.edit('op.indent', (page) => {
      for (const id of ids) {
        const at = findBlock(page.blocks, id);
        if (!at || at.index === 0) continue;
        const prev = at.list[at.index - 1];
        if (!canHaveChildren(prev.type) && !isToggleType(prev.type)) continue;
        at.list.splice(at.index, 1);
        (prev.children ??= []).push(at.block);
        if (isToggleType(prev.type)) prev.props.open = true;
      }
    }, focus ?? undefined);
  }

  /** Shift+Tab: moves out to after its parent; the blocks after it come along as its children (Notion). */
  outdentBlocks(ids) {
    const focus = this.currentFocus();
    this.edit('op.outdent', (page) => {
      for (const id of [...ids].reverse()) {
        const at = findBlock(page.blocks, id);
        if (!at?.parent || at.parent.type === 'column') continue;
        const parentAt = findBlock(page.blocks, at.parent.id);
        if (!parentAt) continue;
        const after = at.list.splice(at.index);
        const block = after.shift();
        (block.children ??= []).push(...after);
        parentAt.list.splice(parentAt.index + 1, 0, block);
      }
    }, focus ?? undefined);
  }

  /** Moves blocks next to another block: 'before' | 'after' | 'inside' | 'left' | 'right' (columns). */
  moveBlocks(ids, targetId, where) {
    if (ids.includes(targetId)) return;
    this.edit('op.moveBlock', (page) => {
      const moving = [];
      for (const id of ids) {
        const at = findBlock(page.blocks, id);
        if (!at) continue;
        // Never into itself.
        if (findBlock(at.block.children ?? [], targetId)) return;
        moving.push(at.block);
      }
      for (const block of moving) { const at = findBlock(page.blocks, block.id); at.list.splice(at.index, 1); }
      const target = findBlock(page.blocks, targetId);
      if (!target) { page.blocks.push(...moving); return; }
      if (where === 'inside') { (target.block.children ??= []).push(...moving); if (isToggleType(target.block.type)) target.block.props.open = true; }
      else if (where === 'left' || where === 'right') {
        if (target.parent?.type === 'column') {
          // Into the row of columns that holds the target: a new column beside its column.
          const columnsAt = findBlock(page.blocks, findColumnsOf(page.blocks, target.parent.id));
          const columns = columnsAt?.block;
          if (columns) {
            const index = columns.children.findIndex((c) => c.id === target.parent.id);
            columns.children.splice(index + (where === 'right' ? 1 : 0), 0, { ...createBlock('text'), type: 'column', children: moving });
            columns.props.widths = null;
          }
        } else {
          const column = (children) => ({ ...createBlock('text'), type: 'column', children });
          const pair = where === 'left' ? [column(moving), column([target.block])] : [column([target.block]), column(moving)];
          const columns = { ...createBlock('text'), type: 'columns', props: {}, children: pair };
          target.list.splice(target.index, 1, columns);
        }
      } else target.list.splice(target.index + (where === 'after' ? 1 : 0), 0, ...moving);
      cleanColumns(page.blocks);
    }, null);
  }

  /** Ctrl+Shift+↑ / ↓: one place up or down among its siblings. */
  nudgeBlocks(ids, direction) {
    const focus = this.currentFocus();
    this.edit('op.moveBlock', (page) => {
      const ats = ids.map((id) => findBlock(page.blocks, id)).filter(Boolean);
      if (!ats.length) return;
      const list = ats[0].list;
      const indexes = ats.map((a) => a.index).sort((a, b) => a - b);
      if (direction < 0 && indexes[0] === 0) return;
      if (direction > 0 && indexes.at(-1) >= list.length - 1) return;
      const items = indexes.map((i) => list[i]);
      for (const i of [...indexes].reverse()) list.splice(i, 1);
      list.splice(indexes[0] + direction, 0, ...items);
    }, focus ?? undefined);
  }

  setColor(ids, color) {
    this.edit('op.color', (page) => {
      for (const id of ids) { const at = findBlock(page.blocks, id); if (at) { if (color === 'default') delete at.block.props.color; else at.block.props.color = color; } }
    }, null);
  }

  // ───────────────────────── block selection

  selectBlocks(ids, { add = false } = {}) {
    if (!add) this.selection.clear();
    for (const id of ids) this.selection.add(id);
    for (const el of this.host.querySelectorAll('.block')) el.classList.toggle('selected', this.selection.has(el.dataset.id));
    if (this.selection.size) {
      document.getSelection()?.removeAllRanges();
      if (document.activeElement !== this.host) this.host.focus({ preventScroll: true });
    }
    this.app.selectionChanged?.(this);
  }

  clearSelection() {
    if (!this.selection.size) return;
    this.selection.clear();
    for (const el of this.host.querySelectorAll('.block.selected')) el.classList.remove('selected');
    this.app.selectionChanged?.(this);
  }

  /** Selected ids in page order, without blocks inside other selected blocks. */
  selectedIds() {
    const out = [];
    walk(this.page?.blocks ?? [], (block, list, index, depth, parent) => {
      if (this.selection.has(block.id) && !(parent && this.hasSelectedAncestor(block.id))) out.push(block.id);
    });
    return out;
  }

  hasSelectedAncestor(id) {
    let el = this.host.querySelector(`.block[data-id="${CSS.escape(id)}"]`)?.parentElement?.closest('.block');
    while (el) { if (this.selection.has(el.dataset.id)) return true; el = el.parentElement?.closest('.block'); }
    return false;
  }

  /** Blocks in order (for Shift+↑↓ and drag selection). */
  orderedBlockEls() {
    return [...this.host.querySelectorAll('.page-blocks .block')].filter((el) => !el.closest('.db-host') && el.dataset.type !== 'column');
  }

  // ───────────────────────── events

  bind() {
    this.abort = new AbortController();
    const opts = { signal: this.abort.signal };
    const h = this.host;
    // While a handler runs, `pageId` follows its target (a synced copy edits the original's page).
    const on = (fn) => (e) => { const was = this.eventTarget; this.eventTarget = e.target; try { return fn(e); } finally { this.eventTarget = was; } };
    h.addEventListener('input', on((e) => this.onInput(e)), opts);
    h.addEventListener('beforeinput', on((e) => this.onBeforeInput(e)), opts);
    h.addEventListener('keydown', on((e) => this.onKeyDown(e)), opts);
    h.addEventListener('click', on((e) => this.onClick(e)), opts);
    h.addEventListener('pointerdown', on((e) => this.onPointerDown(e)), opts);
    h.addEventListener('paste', on((e) => this.onPaste(e)), opts);
    h.addEventListener('copy', on((e) => this.onCopy(e, false)), opts);
    h.addEventListener('cut', on((e) => this.onCopy(e, true)), opts);
    h.addEventListener('focusin', (e) => this.onFocusIn(e), opts);
    h.addEventListener('compositionstart', () => { this.composing = true; }, opts);
    h.addEventListener('compositionend', (e) => { this.composing = false; this.onInput(e); }, opts);
    h.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); this.showDropLine(e); } }, opts);
    h.addEventListener('dragleave', () => this.hideDropLine(), opts);
    h.addEventListener('drop', (e) => this.onDropFiles(e), opts);
    h.addEventListener('dblclick', (e) => { if (e.target.closest('.media.image img')) Menus.openImageViewer(this, e.target.closest('.block').dataset.id); }, opts);
    h.addEventListener('contextmenu', (e) => this.onContextMenu(e), opts);
    document.addEventListener('selectionchange', () => this.onSelectionChange(), opts);
    h.addEventListener('mouseover', (e) => this.onHover(e), opts);
  }

  onFocusIn(e) {
    if (e.target.closest?.('[data-field], [data-cell]') && this.selection.size) this.clearSelection();
    if (e.target.matches?.('.code-input')) autoSize(e.target);
  }

  onHover(e) {
    // The handle shows for the block under the pointer only (nested blocks: the innermost).
    const block = e.target.closest?.('.block');
    if (block === this.hovered) return;
    this.hovered?.classList.remove('hover');
    this.hovered = block && this.host.contains(block) && !block.closest('.db-host') ? block : null;
    this.hovered?.classList.add('hover');
  }

  onBeforeInput(e) {
    const field = e.target.closest?.('[data-field="title"]');
    if (field && (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak')) e.preventDefault();
  }

  onInput(e) {
    const el = e.target;
    if (!el?.closest || inPopover(el)) return;
    if (el.closest('.db-host')) return;
    if (el.dataset.field === 'title') { this.storeTitle(el); return; }
    if (el.matches('.code-input')) {
      const view = el.parentElement.querySelector('.code-view code');
      const block = this.find(el.closest('.block').dataset.id)?.block;
      if (view) view.innerHTML = `${highlightCode(el.value, block?.props.language ?? 'plain')}\n`;
      autoSize(el);
      this.storeField(el);
      return;
    }
    const field = el.closest('[data-field], [data-cell]');
    if (!field) return;
    if (this.composing || e.isComposing) { this.storeField(field); return; }
    if (field.dataset.field === 'text' && this.app.settings.markdownShortcuts) {
      if (this.blockShortcutOnInput(field)) return;
      if (inlineMarkdown(field)) { /* formatted in place */ }
    }
    if (this.app.settings.smartPairs) smartReplace(field);
    this.storeField(field);
    this.watchTriggers(field, e);
  }

  /** "```" and "---" typed at the start of an empty line. */
  blockShortcutOnInput(field) {
    const text = plainText(sanitizeInline(field.innerHTML));
    const blockEl = field.closest('.block');
    const id = blockEl.dataset.id;
    if (text === '```' || text === '···') {
      this.edit('op.turnInto', (page) => { const at = findBlock(page.blocks, id); at.block.type = 'code'; at.block.text = ''; at.block.props = { language: 'plain' }; }, { blockId: id, field: 'code', offset: 0 });
      return true;
    }
    if (text === '---' || text === '—-' || text === '___') {
      const next = createBlock('text');
      this.edit('op.addBlock', (page) => { const at = findBlock(page.blocks, id); at.block.type = 'divider'; at.block.text = ''; at.block.props = {}; at.list.splice(at.index + 1, 0, next); }, { blockId: next.id, field: 'text', offset: 0 });
      return true;
    }
    return false;
  }

  /** "/" commands, "@" mentions, "[[" page links, ":" emoji: menus that follow the typing. */
  watchTriggers(field, e) {
    const before = textBeforeCaret(field);
    if (!before) return;
    if (this.slash?.field === field) { Menus.updateTrigger(this, field); return; }
    const text = before.text;
    const ch = text.slice(-1);
    const prev = text.slice(-2, -1);
    const boundary = !prev || /\s| /.test(prev);
    if (e.inputType && !e.inputType.startsWith('insert')) return;
    if (ch === '/' && boundary) Menus.openSlashMenu(this, field, 'slash');
    else if (ch === '@' && boundary) Menus.openSlashMenu(this, field, 'mention');
    else if (text.endsWith('[[')) Menus.openSlashMenu(this, field, 'link');
    else if (/(^|\s):[\p{L}\p{N}_]{2}$/u.test(text)) Menus.openSlashMenu(this, field, 'emoji', 3);
  }

  onSelectionChange() {
    if (this.destroyed) return;
    clearTimeout(this.selTimer);
    this.selTimer = setTimeout(() => Menus.updateSelectionToolbar(this), 60);
  }

  onKeyDown(e) {
    if (e.defaultPrevented || inPopover(e.target)) return;
    if (e.target.closest?.('.db-host')) return;
    if (Menus.commentKey(this, e)) return;
    // A trigger menu (slash, mention) takes ↑ ↓ Enter Esc while it is open.
    if (this.slash && Menus.triggerKey(this, e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const field = e.target.closest?.('[data-field], [data-cell]');
    if (e.isComposing || e.keyCode === 229) return;
    // Block selection mode (no caret): keys act on the selected blocks.
    if (!field && this.selection.size) { this.selectionKey(e); return; }
    if (!field) return;
    if (field.dataset.field === 'title') { this.titleKey(e, field); return; }
    // Space at the start of an empty line asks AI (as in Notion); Ctrl+J asks about the block.
    if (e.key === ' ' && !mod && !e.shiftKey && this.app.ai && this.app.settings.aiOnSpace !== false && field.dataset.field === 'text' && field.closest('.block')?.dataset.type === 'text' && !field.textContent.length && this.editable) {
      e.preventDefault();
      this.app.ai.openAtBlock(this, field.closest('.block').dataset.id, field);
      return;
    }
    const blockEl = field.closest('.block');
    const id = blockEl.dataset.id;
    const type = blockEl.dataset.type;
    if (field.dataset.cell) { this.cellKey(e, field, id); return; }
    if (field.dataset.field === 'caption') { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.newLineAfter(id); } return; }
    if (field.dataset.field === 'code') { this.codeKey(e, field, id); return; }
    // Formatting.
    if (mod && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') { e.preventDefault(); document.execCommand('bold'); return this.afterFormat(field); }
      if (key === 'i') { e.preventDefault(); document.execCommand('italic'); return this.afterFormat(field); }
      if (key === 'u') { e.preventDefault(); document.execCommand('underline'); return this.afterFormat(field); }
      if (key === 's' && e.shiftKey) { e.preventDefault(); document.execCommand('strikeThrough'); return this.afterFormat(field); }
      if (key === 'e' && !e.shiftKey) { e.preventDefault(); Menus.toggleInlineCode(this, field); return undefined; }
      if (key === 'k' && !e.shiftKey) { e.preventDefault(); Menus.openLinkEditor(this, field); return undefined; }
      if (key === 'h' && e.shiftKey) { e.preventDefault(); Menus.applyInlineColor(this, field, this.lastColor ?? 'yellow_bg'); return undefined; }
      if (key === 'm' && e.shiftKey) { e.preventDefault(); Menus.openComments(this, id, { compose: true }); return undefined; }
      if (key === 'd') { e.preventDefault(); this.duplicateBlocks([id]); return undefined; }
      if (key === 'a' && !e.shiftKey) {
        const at = getSelectionOffsets(field);
        if (at && at.start === 0 && at.end >= lengthOf(field)) { e.preventDefault(); this.selectBlocks(this.orderedBlockEls().filter((el) => !el.parentElement.closest('.block')).map((el) => el.dataset.id)); }
        return undefined;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (type === 'todo') { const at = this.find(id); this.setProps(id, { checked: !at.block.props.checked }, 'op.check'); this.focusAfter = this.currentFocus(); }
        else if (isToggleType(type)) { const at = this.find(id); this.focusAfter = this.currentFocus(); this.setProps(id, { open: !at.block.props.open }, 'op.toggle'); }
        return undefined;
      }
      if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.nudgeBlocks([id], e.key === 'ArrowUp' ? -1 : 1); return undefined; }
    }
    if (mod && e.altKey && /^[0-9]$/.test(e.key)) { e.preventDefault(); this.turnBlocks([id], DIGIT_TYPES[e.key]); return undefined; }
    if (mod && e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); Menus.openComments(this, id, { compose: true }); return undefined; }
    switch (e.key) {
      case 'Enter':
        if (e.shiftKey) { e.preventDefault(); insertLineBreak(field); this.storeField(field); return undefined; }
        e.preventDefault();
        return this.enterKey(field, id, type);
      case 'Backspace': {
        const at = getSelectionOffsets(field);
        if (!at || at.start !== 0 || at.end !== 0) return undefined;
        e.preventDefault();
        return this.backspaceAtStart(field, id, type);
      }
      case 'Delete': {
        if (!isCaretAtEnd(field)) return undefined;
        e.preventDefault();
        return this.mergeNext(field, id);
      }
      case 'Tab':
        e.preventDefault();
        if (e.shiftKey) this.outdentBlocks([id]); else this.indentBlocks([id]);
        return undefined;
      case 'Escape':
        e.preventDefault();
        if (popoverOpen()) { closeAllPopovers(); return undefined; }
        field.blur();
        this.selectBlocks([id]);
        return undefined;
      case 'ArrowUp': case 'ArrowDown': {
        if (e.shiftKey) {
          // Shift+↑ / ↓ at the edge of the text: select blocks.
          if ((e.key === 'ArrowUp' && isCaretAtStart(field)) || (e.key === 'ArrowDown' && isCaretAtEnd(field))) { e.preventDefault(); this.selectBlocks([id]); }
          return undefined;
        }
        if (e.altKey || mod) return undefined;
        const edge = e.key === 'ArrowUp' ? 'first' : 'last';
        if (!caretOnEdgeLine(field, edge)) return undefined;
        const target = this.neighbourField(id, e.key === 'ArrowUp' ? -1 : 1);
        if (!target) return undefined;
        e.preventDefault();
        const x = caretRect(field).left;
        target.focus({ preventScroll: true });
        if (target.tagName === 'TEXTAREA') target.setSelectionRange(edge === 'first' ? target.value.length : 0, edge === 'first' ? target.value.length : 0);
        else caretAtX(target, x, edge === 'first' ? 'last' : 'first');
        target.closest('.block')?.scrollIntoView({ block: 'nearest' });
        return undefined;
      }
      case 'ArrowLeft': case 'ArrowRight': {
        if (e.shiftKey || mod || e.altKey) return undefined;
        const left = e.key === 'ArrowLeft';
        if (left ? !isCaretAtStart(field) : !isCaretAtEnd(field)) return undefined;
        const target = this.neighbourField(id, left ? -1 : 1);
        if (!target) return undefined;
        e.preventDefault();
        target.focus({ preventScroll: true });
        if (target.tagName === 'TEXTAREA') { const at = left ? target.value.length : 0; target.setSelectionRange(at, at); }
        else if (left) caretToEnd(target); else setCaret(target, 0);
        return undefined;
      }
      case ' ': {
        if (field.dataset.field !== 'text' || !this.app.settings.markdownShortcuts) return undefined;
        const at = getSelectionOffsets(field);
        if (!at || at.start !== at.end) return undefined;
        const lead = plainText(splitHtml(field, at.start)[0]);
        const shortcut = /^\d+[.)]$/.test(lead) ? 'numbered' : LINE_SHORTCUTS[lead];
        if (!shortcut || BLOCK_TYPES[type]?.md === lead) return undefined;
        e.preventDefault();
        const rest = splitHtml(field, at.start)[1];
        if (shortcut === 'equation') {
          this.edit('op.turnInto', (page) => { const b = findBlock(page.blocks, id).block; b.type = 'equation'; b.text = ''; b.props = { tex: plainText(rest) }; }, null);
          requestAnimationFrame(() => Menus.openEquationEditor(this, id));
          return undefined;
        }
        this.edit('op.turnInto', (page) => {
          const b = findBlock(page.blocks, id).block;
          b.text = rest;
          turnInto(b, shortcut);
          if (shortcut === 'todo') b.props.checked = lead === '[x]';
        }, { blockId: id, field: 'text', offset: 0 });
        return undefined;
      }
      default: return undefined;
    }
  }

  afterFormat(field) {
    this.storeField(field);
    Menus.updateSelectionToolbar(this);
  }

  /** The editable field of the block before / after this one (in reading order). */
  neighbourField(id, direction) {
    const fields = [...this.host.querySelectorAll('.page-blocks [data-field="text"], .page-blocks .code-input, .page-blocks [data-cell]')]
      .filter((el) => !el.closest('.db-host') && el.isContentEditable !== false && el.offsetParent !== null);
    const own = fields.filter((el) => el.closest('.block')?.dataset.id === id);
    const index = direction < 0 ? fields.indexOf(own[0]) : fields.indexOf(own.at(-1));
    if (index < 0) return null;
    const target = fields[index + direction];
    if (!target && direction < 0) return this.host.querySelector('.page-title');
    return target ?? null;
  }

  titleKey(e, field) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const page = this.page;
      const first = page.blocks[0];
      if (page.database && !page.database.inline) return;
      if (first && isTextType(first.type) && isEmptyRich(first.text)) { this.focusBlock(first.id, 0); return; }
      const block = createBlock('text');
      this.edit('op.addBlock', (p) => p.blocks.unshift(block), { blockId: block.id, field: 'text', offset: 0 });
    } else if (e.key === 'ArrowDown' || (e.key === 'ArrowRight' && isCaretAtEnd(field))) {
      const first = this.host.querySelector('.page-blocks [data-field="text"], .page-blocks .code-input');
      if (first && (e.key === 'ArrowDown' || isCaretAtEnd(field))) { e.preventDefault(); first.focus(); if (first.tagName === 'TEXTAREA') first.setSelectionRange(0, 0); else setCaret(first, 0); }
    } else if (e.key === 'Tab') e.preventDefault();
  }

  /** Enter: splits the line; an empty list item turns back into text (or moves out one level). */
  enterKey(field, id, type) {
    const at = this.find(id);
    if (!at) return;
    const offsets = getSelectionOffsets(field) ?? { start: lengthOf(field), end: lengthOf(field) };
    if (offsets.start !== offsets.end) { document.execCommand('delete'); }
    const caret = getSelectionOffsets(field)?.start ?? lengthOf(field);
    const [before, after] = splitHtml(field, caret);
    const empty = isEmptyRich(sanitizeInline(field.innerHTML));
    if (empty && ['bulleted', 'numbered', 'todo', 'toggle', 'quote', 'callout'].includes(type) && !at.block.children?.length) {
      if (at.parent && at.parent.type !== 'column' && ['bulleted', 'numbered', 'todo', 'toggle'].includes(at.parent.type)) { this.outdentBlocks([id]); return; }
      this.turnBlocks([id], 'text');
      return;
    }
    const nextType = ['bulleted', 'numbered', 'todo'].includes(type) ? type : 'text';
    const next = createBlock(nextType, sanitizeInline(after));
    const toggleInside = isToggleType(type) && at.block.props.open && caret >= lengthOf(field);
    const atStartWithText = caret === 0 && !empty;
    this.edit('op.splitBlock', (page) => {
      const here = findBlock(page.blocks, id);
      if (atStartWithText) {
        // Enter at the start: a new empty line above (the block keeps its type and children).
        here.list.splice(here.index, 0, createBlock(nextType === type ? type : 'text'));
        return;
      }
      here.block.text = sanitizeInline(before);
      if (toggleInside) { (here.block.children ??= []).unshift(next); return; }
      // A list item's children stay with it; the new item goes after.
      if (type === 'callout' || type === 'quote') { here.list.splice(here.index + 1, 0, next); return; }
      if (here.block.children?.length && !isToggleType(type) && caret < lengthOf(field)) { next.children = here.block.children; here.block.children = []; }
      if (here.block.children?.length && !isToggleType(type)) { here.block.children.unshift(next); return; }
      here.list.splice(here.index + 1, 0, next);
    }, atStartWithText ? { blockId: id, field: 'text', offset: 0 } : { blockId: next.id, field: 'text', offset: 0 });
  }

  /** Backspace at the start of a line. */
  backspaceAtStart(field, id, type) {
    const at = this.find(id);
    if (!at) return;
    // A styled line first becomes plain text (Notion), then moves out, then joins the line above.
    if (type !== 'text') { this.turnBlocks([id], 'text', { focus: false }); this.focusAfter = { blockId: id, field: 'text', offset: 0 }; this.render(); return; }
    if (at.parent && at.parent.type !== 'column' && at.index === at.list.length - 1) { this.outdentBlocks([id]); return; }
    const order = visibleOrder(this.page.blocks);
    const index = order.findIndex((b) => b.id === id);
    const prev = order.slice(0, index).reverse()[0];
    if (!prev) {
      if (isEmptyRich(at.block.text) && this.page.blocks.length > 1) { this.deleteBlocks([id], { focusPrevious: false }); this.focusTitle(); }
      else this.focusTitle();
      return;
    }
    if (!isTextType(prev.type)) {
      // The block above is not text (image, divider …): an empty line goes, otherwise the block above is selected.
      if (isEmptyRich(at.block.text) && !at.block.children?.length) { this.ws.change('op.deleteBlock', () => { const page = this.ws.touch(this.pageId); const here = findBlock(page.blocks, id); here.list.splice(here.index, 1); }); this.focusAfter = { blockId: prev.id, select: true }; this.render(); }
      else this.selectBlocks([prev.id]);
      return;
    }
    const prevLength = lengthOf(this.fieldOf(prev.id) ?? document.createElement('div'));
    const html = sanitizeInline(field.innerHTML);
    this.edit('op.mergeBlock', (page) => {
      const here = findBlock(page.blocks, id);
      const above = findBlock(page.blocks, prev.id);
      above.block.text = sanitizeInline(`${above.block.text ?? ''}${html}`);
      here.list.splice(here.index, 1);
      if (here.block.children?.length) (above.block.children ??= []).push(...here.block.children);
    }, { blockId: prev.id, field: 'text', offset: prevLength });
  }

  /** Delete at the end of a line: the next line joins it. */
  mergeNext(field, id) {
    const order = visibleOrder(this.page.blocks);
    const index = order.findIndex((b) => b.id === id);
    const next = order[index + 1];
    if (!next || !isTextType(next.type)) return;
    const length = lengthOf(field);
    this.edit('op.mergeBlock', (page) => {
      const here = findBlock(page.blocks, id);
      const below = findBlock(page.blocks, next.id);
      here.block.text = sanitizeInline(`${sanitizeInline(field.innerHTML)}${below.block.text ?? ''}`);
      below.list.splice(below.index, 1);
      if (below.block.children?.length) (here.block.children ??= []).push(...below.block.children);
    }, { blockId: id, field: 'text', offset: length });
  }

  newLineAfter(id) {
    this.insertAfter(id, createBlock('text'));
  }

  codeKey(e, field, id) {
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: end, value } = field;
      if (e.shiftKey) {
        const lineStart = value.lastIndexOf('\n', s - 1) + 1;
        if (value.startsWith('  ', lineStart)) { field.value = value.slice(0, lineStart) + value.slice(lineStart + 2); field.setSelectionRange(Math.max(lineStart, s - 2), Math.max(lineStart, end - 2)); }
      } else { field.setRangeText('  ', s, end, 'end'); }
      field.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      field.blur();
      this.selectBlocks([id]);
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.shiftKey && false)) {
      e.preventDefault();
      this.newLineAfter(id);
    } else if (e.key === 'ArrowDown' && field.selectionStart === field.value.length) {
      const target = this.neighbourField(id, 1);
      if (target) { e.preventDefault(); target.focus(); if (target.tagName !== 'TEXTAREA') setCaret(target, 0); }
    } else if (e.key === 'ArrowUp' && field.selectionStart === 0) {
      const target = this.neighbourField(id, -1);
      if (target) { e.preventDefault(); target.focus(); if (target.tagName !== 'TEXTAREA') caretToEnd(target); }
    } else if (e.key === 'Backspace' && !field.value) {
      e.preventDefault();
      this.edit('op.turnInto', (page) => { const b = findBlock(page.blocks, id).block; b.type = 'text'; b.text = ''; b.props = {}; }, { blockId: id, field: 'text', offset: 0 });
    }
  }

  cellKey(e, field, id) {
    const [r, c] = field.dataset.cell.split(',').map(Number);
    const at = this.find(id);
    const rows = at?.block.props.rows ?? [];
    const cols = Math.max(...rows.map((row) => row.length));
    const go = (row, col) => { const target = this.fieldOf(id, 'text', `${row},${col}`); if (target) { target.focus(); caretToEnd(target); return true; } return false; };
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) { if (c > 0) go(r, c - 1); else if (r > 0) go(r - 1, cols - 1); return; }
      if (c < cols - 1) go(r, c + 1);
      else if (r < rows.length - 1) go(r + 1, 0);
      else { Menus.tableEdit(this, id, 'addRow', rows.length); this.focusAfter = { blockId: id, field: 'text', cell: `${r + 1},0`, offset: 0 }; }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r < rows.length - 1) go(r + 1, c); else this.newLineAfter(id);
    } else if (e.key === 'ArrowUp' && caretOnEdgeLine(field, 'first') && r > 0) { e.preventDefault(); go(r - 1, c); }
    else if (e.key === 'ArrowDown' && caretOnEdgeLine(field, 'last') && r < rows.length - 1) { e.preventDefault(); go(r + 1, c); }
    else if (e.key === 'Escape') { e.preventDefault(); field.blur(); this.selectBlocks([id]); }
    else if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]); this.storeField(field); }
  }

  /** Keys while blocks are selected (no caret). */
  selectionKey(e) {
    const ids = this.selectedIds();
    if (!ids.length) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); this.deleteBlocks(ids); return; }
    if (e.key === 'Escape') { e.preventDefault(); this.clearSelection(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const last = ids.at(-1);
      this.clearSelection();
      const field = this.fieldOf(last);
      if (field) { field.focus(); caretToEnd(field); } else this.insertAfter(last, createBlock('text'));
      return;
    }
    if (e.key === 'Tab') { e.preventDefault(); if (e.shiftKey) this.outdentBlocks(ids); else this.indentBlocks(ids); this.restoreSelection(ids); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); this.duplicateBlocks(ids); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selectBlocks(this.orderedBlockEls().filter((el) => !el.parentElement.closest('.block')).map((el) => el.dataset.id)); return; }
    if (mod && e.altKey && /^[0-9]$/.test(e.key)) { e.preventDefault(); this.turnBlocks(ids, DIGIT_TYPES[e.key], { focus: false }); this.restoreSelection(ids); return; }
    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.nudgeBlocks(ids, e.key === 'ArrowUp' ? -1 : 1); this.restoreSelection(ids); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const els = this.orderedBlockEls().filter((el) => !el.parentElement.closest('.block.selected') || this.selection.has(el.dataset.id));
      const indexes = ids.map((id) => els.findIndex((el) => el.dataset.id === id)).filter((i) => i >= 0);
      if (!indexes.length) return;
      if (e.shiftKey) {
        const next = e.key === 'ArrowUp' ? Math.min(...indexes) - 1 : Math.max(...indexes) + 1;
        if (els[next]) this.selectBlocks([els[next].dataset.id], { add: true });
      } else {
        const next = e.key === 'ArrowUp' ? Math.min(...indexes) - 1 : Math.max(...indexes) + 1;
        if (els[next]) this.selectBlocks([els[next].dataset.id]);
      }
      return;
    }
    if (mod && e.key.toLowerCase() === 'c') return; // copy event
    if (e.key.length === 1 && !mod && !e.altKey) {
      // Typing replaces? No: Notion starts editing the last selected block.
      const field = this.fieldOf(ids.at(-1));
      if (field) { this.clearSelection(); field.focus(); caretToEnd(field); }
    }
  }

  restoreSelection(ids) {
    requestAnimationFrame(() => this.selectBlocks(ids.filter((id) => this.host.querySelector(`.block[data-id="${CSS.escape(id)}"]`))));
  }

  // ───────────────────────── clicks

  onClick(e) {
    if (e.target.closest('.db-host') || inPopover(e.target)) return;
    const target = e.target.closest('[data-act]');
    if (!target) {
      // A click on a mention or link.
      const mention = e.target.closest('.mention-page[data-page]');
      if (mention) { e.preventDefault(); this.app.openPage(mention.dataset.page, { newTab: e.ctrlKey || e.metaKey }); return; }
      const link = e.target.closest('a[href]');
      if (link && link.closest('[contenteditable]') && (e.ctrlKey || e.metaKey || !link.closest('[contenteditable="true"]'))) {
        e.preventDefault();
        const href = link.getAttribute('href');
        if (href.startsWith('page:')) this.app.openPage(href.slice(5)); else this.app.openExternal(href);
      } else if (link && link.closest('[contenteditable="true"]')) {
        e.preventDefault();
        Menus.openLinkHover(this, link);
      }
      const eq = e.target.closest('.eq[data-tex]');
      if (eq && this.editable) Menus.openInlineEquation(this, eq);
      const date = e.target.closest('.mention-date[data-date]');
      if (date && this.editable && date.closest('[contenteditable="true"]')) Menus.openDateMention(this, date);
      return;
    }
    const act = target.dataset.act;
    const blockEl = target.closest('.block');
    const id = blockEl?.dataset.id;
    switch (act) {
      case 'check': { const at = this.find(id); if (at && this.editable) { this.focusAfter = null; this.setProps(id, { checked: !at.block.props.checked }, 'op.check'); } break; }
      case 'toggle': { const at = this.find(id); if (at) this.setProps(id, { open: !at.block.props.open }, 'op.toggle'); break; }
      case 'toggle-fill': { const block = createBlock('text'); this.insertAfter(id, block, { inside: true }); break; }
      case 'column-fill': { const column = target.dataset.column; const block = createBlock('text'); this.edit('op.addBlock', (page) => { const at = findBlock(page.blocks, column); if (at) (at.block.children ??= []).push(block); }, { blockId: block.id, field: 'text', offset: 0 }); break; }
      case 'add-below': {
        const block = createBlock('text');
        if (e.altKey) this.edit('op.addBlock', (page) => { const at = findBlock(page.blocks, id); at.list.splice(at.index, 0, block); }, { blockId: block.id, field: 'text', offset: 0 });
        else this.insertAfter(id, block);
        requestAnimationFrame(() => { const field = this.fieldOf(block.id); if (field) { field.textContent = '/'; caretToEnd(field); this.storeField(field); Menus.openSlashMenu(this, field, 'slash'); } });
        break;
      }
      case 'handle': this.selectBlocks(this.selection.has(id) ? [...this.selection] : [id]); Menus.openBlockMenu(this, this.selectedIds(), target); break;
      case 'callout-icon': if (this.editable) this.app.pickEmoji(target).then((value) => { if (value !== null) this.setProps(id, { icon: value || '💡' }); }); break;
      case 'code-lang': if (this.editable) Menus.openCodeLanguage(this, id, target); break;
      case 'code-copy': { const at = this.find(id); this.app.copyText(at?.block.text ?? '').then(() => this.app.notify('success', this.t('editor.copied'))); break; }
      case 'code-wrap': { const at = this.find(id); this.setProps(id, { wrap: !at.block.props.wrap }); break; }
      case 'equation': if (this.editable) Menus.openEquationEditor(this, id); break;
      case 'media-pick': if (this.editable) Menus.openMediaPicker(this, id, target); break;
      case 'url-pick': if (this.editable) Menus.openUrlPicker(this, id, target); break;
      case 'media-menu': e.stopPropagation(); Menus.openMediaMenu(this, id, target); break;
      case 'file-open': { const at = this.find(id); if (at) Menus.openFile(this, at.block); break; }
      case 'bookmark-open': { e.preventDefault(); const at = this.find(id); if (at?.block.props.url) this.app.openExternal(at.block.props.url); break; }
      case 'open-page': if (target.dataset.page && this.ws.page(target.dataset.page)) this.app.openPage(target.dataset.page, { newTab: e.ctrlKey || e.metaKey }); break;
      case 'toc': this.scrollToBlock(target.dataset.target); break;
      case 'table-add-row': Menus.tableEdit(this, id, 'addRow'); break;
      case 'table-add-col': Menus.tableEdit(this, id, 'addCol'); break;
      case 'table-row': Menus.openTableMenu(this, id, 'row', Number(target.dataset.row), target); break;
      case 'table-col': Menus.openTableMenu(this, id, 'col', Number(target.dataset.col), target); break;
      case 'button-run': Menus.runButton(this, id); break;
      case 'button-edit': Menus.openButtonEditor(this, id, target); break;
      case 'synced-copy': Menus.copySynced(this, id); break;
      case 'synced-unsync': Menus.unsyncBlock(this, id); break;
      case 'synced-places': Menus.openSyncedPlaces(this, id, target); break;
      case 'suggest-accept': acceptSuggestion(this.ws, this.pageId, target.dataset.sid, findBlock); break;
      case 'suggest-reject': rejectSuggestion(this.ws, this.pageId, target.dataset.sid, findBlock); break;
      case 'code-lines': { const at = this.find(id); this.setProps(id, { lineNumbers: !at.block.props.lineNumbers }); break; }
      case 'ai-run': this.app.ai?.runBlock(this, id, target); break;
      case 'ai-edit': this.app.ai?.editBlockPrompt(this, id, target); break;
      case 'page-to-toggle': Menus.pageToToggle(this, id); break;
      case 'block-comments': Menus.openComments(this, id, { anchor: target }); break;
      case 'tail': this.tailClick(); break;
      case 'icon': if (this.editable) this.chooseIcon(target); break;
      case 'add-icon': this.chooseIcon(target); break;
      case 'add-cover': this.ws.updatePage(this.pageId, { cover: randomCover() }, { label: 'op.cover' }); break;
      case 'cover-change': this.chooseCover(target); break;
      case 'cover-reposition': Menus.repositionCover(this, target.closest('.page-cover')); break;
      case 'add-page-comment': this.pageCommentOpen = true; this.render(); requestAnimationFrame(() => this.host.querySelector('.page-comments [data-comment-input]')?.focus()); break;
      case 'backlinks': Menus.openBacklinks(this, target); break;
      case 'restore-page': this.ws.restorePage(this.pageId); break;
      case 'destroy-page': this.app.confirmDelete([this.ws.title(this.pageId, this.t('common.untitled'))], 'forever').then((ok) => { if (ok) { this.ws.destroyPage(this.pageId); this.app.closePage?.(this.pageId); } }); break;
      case 'unlock': this.ws.updatePage(this.pageId, { locked: false }, { label: 'op.lock' }); break;
      default: Menus.commentAction?.(this, target, e);
    }
  }

  tailClick() {
    if (!this.editable) return;
    const page = this.page;
    const last = page.blocks.at(-1);
    if (last && isTextType(last.type) && last.type === 'text' && isEmptyRich(last.text) && !last.children?.length) { this.focusBlock(last.id, 0); return; }
    const block = createBlock('text');
    this.edit('op.addBlock', (p) => p.blocks.push(block), { blockId: block.id, field: 'text', offset: 0 });
  }

  async chooseIcon(anchor) {
    const value = await this.app.pickEmoji(anchor);
    if (value === null) return;
    this.ws.updatePage(this.pageId, { icon: value || null }, { label: 'op.icon' });
  }

  async chooseCover(anchor) {
    // The cover's tools stay visible while their picker is up (the pointer moves off the cover to reach it).
    const band = anchor?.closest?.('.page-cover');
    band?.classList.add('tools-pinned');
    const cover = await this.app.pickCover(anchor).finally(() => band?.classList.remove('tools-pinned'));
    if (cover === null) return;
    this.ws.updatePage(this.pageId, { cover: cover || null }, { label: 'op.cover' });
  }

  onContextMenu(e) {
    if (e.target.closest('.db-host') || inPopover(e.target)) return;
    const blockEl = e.target.closest('.block');
    if (!blockEl || e.target.closest('[contenteditable="true"], textarea')) return;
    e.preventDefault();
    const id = blockEl.dataset.id;
    if (!this.selection.has(id)) this.selectBlocks([id]);
    Menus.openBlockMenu(this, this.selectedIds(), { x: e.clientX, y: e.clientY });
  }

  // ───────────────────────── pointer: drag blocks, drag-select, resize

  onPointerDown(e) {
    if (e.button !== 0 || inPopover(e.target)) return;
    if (e.target.closest('.db-host')) return;
    const resize = e.target.closest('[data-resize]');
    if (resize) { Menus.startResize(this, e, resize); return; }
    if (e.target.closest('[data-act="column-resize"]')) { Menus.startColumnResize(this, e, e.target.closest('[data-act="column-resize"]')); return; }
    if (e.target.closest('[data-act="table-col-resize"]')) { Menus.startTableColResize(this, e, e.target.closest('[data-act="table-col-resize"]')); return; }
    const handle = e.target.closest('[data-act="handle"]');
    if (handle && this.editable) { this.startBlockDrag(e, handle.closest('.block')); return; }
    const inField = e.target.closest('[contenteditable="true"], textarea, input, button, a, iframe, video, audio');
    if (inField) {
      if (this.selection.size && !e.shiftKey) this.clearSelection();
      if (e.shiftKey && this.selection.size) { e.preventDefault(); this.extendSelectionTo(e.target.closest('.block')); return; }
      // Dragging from one block's text into another turns into block selection.
      const startBlock = e.target.closest('.block');
      if (startBlock && e.target.closest('[data-field="text"]')) this.watchCrossBlockDrag(e, startBlock);
      return;
    }
    // Pressing in the empty margin: rectangle selection.
    const frame = e.target.closest('.page-frame, .page-scroller');
    if (frame && !e.target.closest('.page-header')) {
      const block = e.target.closest('.block');
      if (block && e.shiftKey && this.selection.size) { e.preventDefault(); this.extendSelectionTo(block); return; }
      this.startRubberBand(e);
    }
  }

  extendSelectionTo(blockEl) {
    if (!blockEl) return;
    const els = this.orderedBlockEls();
    const indexes = [...this.selection].map((id) => els.findIndex((el) => el.dataset.id === id)).filter((i) => i >= 0);
    const target = els.indexOf(blockEl);
    if (target < 0) return;
    const from = indexes.length ? Math.min(...indexes, target) : target;
    const to = indexes.length ? Math.max(...indexes, target) : target;
    this.selectBlocks(els.slice(from, to + 1).filter((el) => !el.parentElement.closest('.block') || true).map((el) => el.dataset.id));
  }

  watchCrossBlockDrag(e, startBlock) {
    const move = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.block');
      if (!el || el === startBlock || startBlock.contains(el) || el.contains(startBlock) || !this.host.contains(el)) return;
      const els = this.orderedBlockEls();
      const a = els.indexOf(startBlock);
      const b = els.indexOf(el);
      if (a < 0 || b < 0) return;
      document.activeElement?.blur?.();
      this.selectBlocks(els.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.dataset.id));
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  startRubberBand(e) {
    const startX = e.clientX;
    const startY = e.clientY;
    let band = null;
    const scroller = this.host.querySelector('.page-scroller');
    const move = (ev) => {
      if (!band && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      ev.preventDefault();
      if (!band) {
        band = document.createElement('div');
        band.className = 'rubber-band';
        document.body.append(band);
        document.activeElement?.blur?.();
      }
      const x1 = Math.min(startX, ev.clientX);
      const y1 = Math.min(startY, ev.clientY);
      const x2 = Math.max(startX, ev.clientX);
      const y2 = Math.max(startY, ev.clientY);
      Object.assign(band.style, { left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` });
      const hits = this.orderedBlockEls().filter((el) => {
        const r = el.querySelector(':scope > .block-row')?.getBoundingClientRect() ?? el.getBoundingClientRect();
        return r.bottom > y1 && r.top < y2 && r.right > x1 && r.left < x2;
      });
      // Outermost blocks only.
      this.selectBlocks(hits.filter((el) => !hits.some((other) => other !== el && other.contains(el))).map((el) => el.dataset.id));
      if (scroller) { const r = scroller.getBoundingClientRect(); if (ev.clientY > r.bottom - 30) scroller.scrollTop += 12; else if (ev.clientY < r.top + 30) scroller.scrollTop -= 12; }
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (band) band.remove();
      else if (this.selection.size) this.clearSelection();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Drag by the ⋮⋮ handle: a line shows where the blocks go; to the side of a block makes columns. */
  startBlockDrag(e, blockEl) {
    e.preventDefault();
    const id = blockEl.dataset.id;
    const ids = this.selection.has(id) ? this.selectedIds() : [id];
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let ghost = null;
    let drop = null;
    const scroller = this.host.querySelector('.page-scroller');
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      if (!dragging) {
        dragging = true;
        this.selectBlocks(ids);
        ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = ids.map((x) => plainText(this.find(x)?.block.text ?? '') || this.t(`block.${this.find(x)?.block.type}`, null, '')).join(' · ').slice(0, 80) || '…';
        document.body.append(ghost);
        document.body.classList.add('dragging-blocks');
      }
      ghost.style.left = `${ev.clientX + 12}px`;
      ghost.style.top = `${ev.clientY + 8}px`;
      drop = this.dropTarget(ev, ids);
      this.showDropLine(null, drop);
      if (scroller) { const r = scroller.getBoundingClientRect(); if (ev.clientY > r.bottom - 40) scroller.scrollTop += 14; else if (ev.clientY < r.top + 40) scroller.scrollTop -= 14; }
      // Over a page in the sidebar: the blocks move into that page.
      this.app.dragOverSidebar?.(ev, true);
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      ghost?.remove();
      document.body.classList.remove('dragging-blocks');
      this.hideDropLine();
      const sidebarPage = this.app.dragOverSidebar?.(ev, false);
      if (!dragging) { this.selectBlocks(ids); Menus.openBlockMenu(this, ids, blockEl.querySelector('[data-act="handle"]')); return; }
      if (sidebarPage && sidebarPage !== this.pageId) { this.moveBlocksToPage(ids, sidebarPage); return; }
      if (drop) this.moveBlocks(ids, drop.id, drop.where);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Where a dragged block would land: { id, where: before|after|inside|left|right, rect }. */
  dropTarget(ev, ids) {
    const els = this.orderedBlockEls().filter((el) => !ids.includes(el.dataset.id) && !ids.some((id) => el.closest(`.block[data-id="${CSS.escape(id)}"]`)));
    let best = null;
    for (const el of els) {
      const row = el.querySelector(':scope > .block-row') ?? el;
      const r = row.getBoundingClientRect();
      if (ev.clientY < r.top - 2 || ev.clientY > r.bottom + 2) continue;
      if (ev.clientX < r.left - 60 || ev.clientX > r.right + 40) continue;
      // The innermost block under the pointer wins.
      if (!best || best.el.contains(el)) best = { el, r };
    }
    if (!best) {
      // Below the last block: after it.
      const last = els.filter((el) => !el.parentElement.closest('.block')).at(-1);
      if (last && ev.clientY > last.getBoundingClientRect().bottom) return { id: last.dataset.id, where: 'after', rect: last.getBoundingClientRect() };
      return null;
    }
    const { el, r } = best;
    const body = el.querySelector(':scope > .block-row > .block-body')?.getBoundingClientRect() ?? r;
    if (el.dataset.type !== 'columns' && ev.clientX < body.left + 24 && ev.clientX < body.left + body.width * 0.12) return { id: el.dataset.id, where: 'left', rect: r };
    if (el.dataset.type !== 'columns' && ev.clientX > body.right - body.width * 0.1) return { id: el.dataset.id, where: 'right', rect: r };
    const type = el.dataset.type;
    if ((isToggleType(type) || canHaveChildren(type)) && ev.clientY > r.top + r.height * 0.5 && ev.clientX > body.left + 40 && type !== 'text') return { id: el.dataset.id, where: 'inside', rect: r };
    return { id: el.dataset.id, where: ev.clientY < r.top + r.height / 2 ? 'before' : 'after', rect: r };
  }

  showDropLine(e, drop = null) {
    let line = document.querySelector('.drop-line');
    if (!line) { line = document.createElement('div'); line.className = 'drop-line'; document.body.append(line); }
    if (e) {
      // Files dragged in from outside.
      const target = this.dropTarget(e, []);
      drop = target;
      this.fileDrop = target;
    }
    if (!drop) { line.hidden = true; return; }
    line.hidden = false;
    const r = drop.rect;
    line.className = `drop-line ${drop.where}`;
    if (drop.where === 'left' || drop.where === 'right') Object.assign(line.style, { left: `${drop.where === 'left' ? r.left - 4 : r.right + 2}px`, top: `${r.top}px`, width: '3px', height: `${r.height}px` });
    else if (drop.where === 'inside') Object.assign(line.style, { left: `${r.left + 28}px`, top: `${r.bottom - 1}px`, width: `${r.width - 28}px`, height: '3px' });
    else Object.assign(line.style, { left: `${r.left}px`, top: `${drop.where === 'before' ? r.top - 2 : r.bottom - 1}px`, width: `${r.width}px`, height: '3px' });
  }

  hideDropLine() {
    document.querySelector('.drop-line')?.remove();
  }

  /** Blocks dropped on a page in the sidebar move into it (at its end). */
  moveBlocksToPage(ids, targetPageId) {
    this.ws.change('op.moveBlock', () => {
      const page = this.ws.touch(this.pageId);
      const target = this.ws.touch(targetPageId);
      for (const id of ids) {
        const at = findBlock(page.blocks, id);
        if (!at) continue;
        at.list.splice(at.index, 1);
        target.blocks.push(at.block);
        // Sub-pages and inline databases change parent too.
        walk([at.block], (b) => { if ((b.type === 'page' || b.type === 'database') && b.props?.pageId) { const sub = this.ws.touch(b.props.pageId); if (sub) sub.parent = { type: 'page', id: targetPageId }; } });
      }
      if (!page.blocks.length) page.blocks.push(createBlock('text'));
    });
    this.app.notify('success', this.t('editor.movedTo', { page: this.ws.title(targetPageId, this.t('common.untitled')) }));
  }

  // ───────────────────────── clipboard

  onCopy(e, cut) {
    const ids = this.selectedIds();
    if (!ids.length || document.activeElement?.closest?.('[contenteditable="true"], textarea')) return;
    e.preventDefault();
    const blocks = ids.map((id) => this.find(id)?.block).filter(Boolean);
    const json = JSON.stringify(blocks);
    const md = pageToMarkdown(this.ws, { ...this.page, blocks }, { language: this.app.lang(), withTitle: false, withProps: false });
    e.clipboardData.setData(BLOCK_CLIP, json);
    e.clipboardData.setData('text/plain', md);
    e.clipboardData.setData('text/html', `<meta charset="utf-8">${blocks.map((b) => `<p>${b.text ?? ''}</p>`).join('')}`);
    this.app.blockClipboard = json;
    this.app.blockClipboardText = md;
    if (cut) this.deleteBlocks(ids);
  }

  onPaste(e) {
    const field = e.target.closest?.('[data-field], [data-cell]');
    if (e.target.closest?.('.db-host') || inPopover(e.target)) return;
    const data = e.clipboardData;
    if (!data) return;
    if (field?.dataset.field === 'code' || field?.dataset.field === 'title') {
      if (field.dataset.field === 'title') { e.preventDefault(); document.execCommand('insertText', false, data.getData('text/plain').replace(/\s*\n\s*/g, ' ')); }
      return;
    }
    const files = [...(data.files ?? [])];
    if (files.length && this.editable) { e.preventDefault(); this.insertFiles(files, field?.closest('.block')?.dataset.id ?? this.selectedIds().at(-1) ?? null); return; }
    const anchorId = field?.closest('.block')?.dataset.id ?? this.selectedIds().at(-1) ?? null;
    const plain = data.getData('text/plain');
    const json = data.getData(BLOCK_CLIP) || (this.app.blockClipboard && plain && plain === this.app.blockClipboardText ? this.app.blockClipboard : '');
    if (json) {
      e.preventDefault();
      try { this.pasteBlocks(cloneBlocks(JSON.parse(json)), anchorId, field); } catch { /* not ours */ }
      return;
    }
    const text = data.getData('text/plain');
    const html = data.getData('text/html');
    if (field?.dataset.cell || field?.dataset.field === 'caption') {
      e.preventDefault();
      document.execCommand('insertHTML', false, html ? sanitizeInline(html).replace(/<br>/g, ' ') : escapeHtml(text).replace(/\n/g, ' '));
      this.storeField(field);
      return;
    }
    // One URL: a link, then the offer to make a bookmark or embed.
    if (/^https?:\/\/\S+$/.test(text.trim()) && !text.includes('\n')) {
      e.preventDefault();
      const url = text.trim();
      const selected = document.getSelection()?.toString();
      if (selected) { document.execCommand('createLink', false, url); this.storeField(field); return; }
      document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>&nbsp;`);
      this.storeField(field);
      Menus.offerUrlEmbed(this, field.closest('.block').dataset.id, url, field);
      return;
    }
    let blocks = null;
    if (html && /<(p|div|h[1-6]|ul|ol|li|table|pre|blockquote|img|br)\b/i.test(html)) {
      blocks = htmlToBlocks(html);
      if (blocks.length === 1 && blocks[0].type === 'text' && !text.includes('\n')) blocks = null;
    } else if (text.includes('\n') || /^(#{1,3} |[-*+] |\d+\. |> |```|\|)/.test(text)) {
      blocks = markdownToBlocks(text).blocks;
    }
    if (!blocks?.length) {
      e.preventDefault();
      document.execCommand('insertHTML', false, html ? sanitizeInline(html) : esc(text).replace(/\r?\n/g, '<br>'));
      this.storeField(field);
      return;
    }
    e.preventDefault();
    this.pasteBlocks(blocks, anchorId, field);
  }

  /** Inserts blocks after the anchor block; into an empty line, the first block replaces it. */
  pasteBlocks(blocks, anchorId, field = null) {
    if (!this.editable || !blocks.length) return;
    // Pasting the beginning into the current line (Notion merges the first text line).
    const lastId = blocks.at(-1).id;
    this.edit('op.paste', (page) => {
      const at = anchorId ? findBlock(page.blocks, anchorId) : null;
      if (!at) { page.blocks.push(...blocks); return; }
      if (field && isTextType(at.block.type) && isEmptyRich(at.block.text) && !at.block.children?.length) at.list.splice(at.index, 1, ...blocks);
      else at.list.splice(at.index + 1, 0, ...blocks);
    }, isTextType(blocks.at(-1).type) ? { blockId: lastId, field: 'text', offset: 'end' } : { blockId: lastId, select: true });
  }

  /** Pictures and files (pasted or dropped) become image / video / audio / file blocks. */
  async insertFiles(files, afterId) {
    const read = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
    const blocks = [];
    for (const file of files) {
      try {
        const data = await read(file);
        const src = this.app.addFile({ name: file.name, type: file.type, size: file.size, data });
        const type = /^image\//.test(file.type) ? 'image' : /^video\//.test(file.type) ? 'video' : /^audio\//.test(file.type) ? 'audio' : 'file';
        blocks.push(createBlock(type, '', { src, name: file.name }));
      } catch (error) { this.app.showError('error.readFile', error); }
    }
    if (blocks.length) this.pasteBlocks(blocks, afterId, null);
  }

  onDropFiles(e) {
    const files = [...(e.dataTransfer?.files ?? [])];
    this.hideDropLine();
    if (!files.length || !this.editable) return;
    e.preventDefault();
    e.stopPropagation();
    const target = this.fileDrop;
    this.insertFiles(files, target?.id ?? this.page.blocks.at(-1)?.id ?? null);
  }
}

// ───────────────────────── helpers

function findColumnsOf(blocks, columnId) {
  let id = null;
  walk(blocks, (block) => { if (block.type === 'columns' && block.children?.some((c) => c.id === columnId)) { id = block.id; return false; } return true; });
  return id;
}

/** Empty columns go; a row of one column becomes its blocks again. */
function cleanColumns(blocks) {
  walk(blocks, (block) => {
    if (block.type === 'columns') block.children = (block.children ?? []).filter((column) => column.children?.length);
  });
  const unwrap = (list) => {
    for (let i = 0; i < list.length; i++) {
      const block = list[i];
      if (block.type === 'columns' && block.children.length <= 1) {
        list.splice(i, 1, ...(block.children[0]?.children ?? []));
        i--;
        continue;
      }
      if (block.children?.length) unwrap(block.children);
    }
  };
  unwrap(blocks);
}

function autoSize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function insertLineBreak(field) {
  const selection = document.getSelection();
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const br = document.createElement('br');
  range.insertNode(br);
  // A line break at the very end needs a second one to show the empty line.
  if (!br.nextSibling || (br.nextSibling.nodeType === 3 && !br.nextSibling.data)) br.after(document.createElement('br'));
  range.setStartAfter(br);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  void field;
}

/** **bold**, *italic*, `code`, ~~strike~~, $$tex$$ and [text](url) become formatting as they are typed. */
function inlineMarkdown(field) {
  const before = textBeforeCaret(field);
  if (!before || before.node?.nodeType !== 3) return false;
  const text = before.text;
  const rules = [
    [/\*\*([^*]+)\*\*$/, 'b'],
    [/__([^_]+)__$/, 'b'],
    [/(?:^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'i'],
    [/(?:^|[\s(])_([^_\s](?:[^_]*[^_\s])?)_$/, 'i'],
    [/`([^`]+)`$/, 'code'],
    [/~~([^~]+)~~$/, 's'],
    [/\$\$([^$]+)\$\$$/, 'eq'],
    [/\[([^\]]+)\]\(([^)\s]+)\)$/, 'a'],
  ];
  for (const [re, tag] of rules) {
    const match = re.exec(text);
    if (!match) continue;
    // The part of the match to replace (italic rules include one char before).
    const full = tag === 'i' && /^[^*_]/.test(match[0]) ? match[0].slice(1) : match[0];
    const start = before.offset - full.length;
    const node = before.node;
    // Code is not formatted further.
    if (node.parentElement?.closest('code')) return false;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, before.offset);
    range.deleteContents();
    let el;
    if (tag === 'a') { el = document.createElement('a'); el.href = match[2]; el.textContent = match[1]; }
    else if (tag === 'eq') { el = document.createElement('span'); el.className = 'eq'; el.dataset.tex = match[1]; el.contentEditable = 'false'; el.innerHTML = texToMathml(match[1], false); }
    else { el = document.createElement(tag); el.textContent = match[1]; }
    range.insertNode(el);
    // The caret goes after the new element, outside it (typing continues unformatted).
    const space = document.createTextNode('​');
    el.after(space);
    const selection = document.getSelection();
    const caret = document.createRange();
    caret.setStart(space, 1);
    caret.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caret);
    return true;
  }
  return false;
}

/** -> → ←  <- ←  => ⇒  -- — (not at the start of a line: "---" is a divider). */
function smartReplace(field) {
  const before = textBeforeCaret(field);
  if (!before || before.node?.nodeType !== 3) return;
  const pairs = [['->', '→'], ['<-', '←'], ['=>', '⇒'], ['<=', '≤'], ['>=', '≥'], ['!=', '≠'], ['(c)', '©']];
  for (const [from, to] of pairs) {
    if (!before.text.endsWith(from)) continue;
    if (from === '<-' && before.text.endsWith('<--')) continue;
    const node = before.node;
    node.data = node.data.slice(0, before.offset - from.length) + to + node.data.slice(before.offset);
    const at = before.offset - from.length + to.length;
    const range = document.createRange();
    range.setStart(node, at);
    range.collapse(true);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
  if (before.text.endsWith('--') && before.text.trim().length > 2 && !/^-+$/.test(before.text.trim())) {
    const node = before.node;
    node.data = `${node.data.slice(0, before.offset - 2)}—${node.data.slice(before.offset)}`;
    const range = document.createRange();
    range.setStart(node, before.offset - 1);
    range.collapse(true);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
  }
}

const COVERS = [
  'linear-gradient(135deg,#667eea 0%,#764ba2 100%)', 'linear-gradient(135deg,#f093fb 0%,#f5576c 100%)', 'linear-gradient(135deg,#4facfe 0%,#00f2fe 100%)',
  'linear-gradient(135deg,#43e97b 0%,#38f9d7 100%)', 'linear-gradient(135deg,#fa709a 0%,#fee140 100%)', 'linear-gradient(135deg,#a18cd1 0%,#fbc2eb 100%)',
  'linear-gradient(135deg,#fccb90 0%,#d57eeb 100%)', 'linear-gradient(135deg,#84fab0 0%,#8fd3f4 100%)', 'linear-gradient(135deg,#30cfd0 0%,#330867 100%)',
];
export const randomCover = () => ({ type: 'gradient', value: COVERS[Math.floor(Math.random() * COVERS.length)] });

export { fromPlain, pageIconHtml };
