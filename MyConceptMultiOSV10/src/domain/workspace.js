// The workspace: every page, database and file the user has, and the edits on them.
//
//   data = {
//     format: 'myconcept', version: 1, name, icon, createdAt,
//     members: [{ id, name, color }], me,             people (mentions, Person properties)
//     sections: { teamspace: [pageId…], private: [pageId…] },   top-level pages in the sidebar
//     favorites: [pageId…], recent: [pageId…],
//     pages: { [id]: Page },
//     files: { [id]: { name, type, size, data } },    uploaded pictures and files (data URLs), referenced as "file:<id>"
//     history: { [pageId]: [{ at, by, title, icon, blocks, props }] },   page history (snapshots)
//   }
//   Page = { id, title, icon, cover, parent: { type: 'workspace' | 'page' | 'database', id?, section? },
//            blocks: [Block], props: { [propertyId]: value }, database?: Database,
//            font, smallText, fullWidth, locked, isTemplate,
//            comments: [Comment], createdAt, createdBy, updatedAt, updatedBy, deletedAt? }
//
// A sub-page sits in its parent's blocks as { type: 'page', props: { pageId } } (an inline database as
// { type: 'database', props: { pageId } }), so the parent decides where it shows. Database rows are pages
// whose parent is the database; their order is database.rowOrder.
//
// Every change goes through change(label, fn): the pages it touches are copied first, so undo/redo can
// put them back (undo snapshots the current state for redo at that moment).
import { cloneBlocks, createBlock, findBlock, flatten, walk, blocksText } from './blocks.js';
import { newId } from './ids.js';
import { linkedPages, plainText, sanitizeInline } from './richtext.js';

export const FORMAT = 'myconcept';
export const VERSION = 1;
export const MEMBER_COLORS = ['#e16259', '#d9730d', '#dfab01', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#787774'];
const HISTORY_LIMIT = 40;
const RECENT_LIMIT = 40;
const UNDO_LIMIT = 300;

const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

/** A page with every field present. */
export function newPage(fields = {}, by = null) {
  const at = Date.now();
  return {
    id: fields.id ?? newId(),
    title: fields.title ?? '',
    icon: fields.icon ?? null,
    cover: fields.cover ?? null,
    parent: fields.parent ?? { type: 'workspace', section: 'private' },
    blocks: fields.blocks ?? [],
    props: fields.props ?? {},
    ...(fields.database ? { database: fields.database } : {}),
    font: fields.font ?? 'default',
    smallText: Boolean(fields.smallText),
    fullWidth: Boolean(fields.fullWidth),
    locked: Boolean(fields.locked),
    ...(fields.isTemplate ? { isTemplate: true } : {}),
    comments: fields.comments ?? [],
    createdAt: fields.createdAt ?? at,
    createdBy: fields.createdBy ?? by,
    updatedAt: fields.updatedAt ?? at,
    updatedBy: fields.updatedBy ?? by,
    ...(fields.deletedAt ? { deletedAt: fields.deletedAt } : {}),
  };
}

/** An empty workspace with one member (the user). */
export function emptyWorkspaceData({ name = 'My Workspace', userName = 'Me', language = 'ko' } = {}) {
  const me = newId();
  return {
    format: FORMAT,
    version: VERSION,
    name,
    icon: null,
    language,
    createdAt: Date.now(),
    members: [{ id: me, name: userName, color: MEMBER_COLORS[4], role: 'owner' }],
    me,
    // Teamspaces: each is a sidebar section (its top-level pages are sections[<id>]); 'teamspace' is the default one.
    teamspaces: [{ id: 'teamspace', name: '', icon: null, members: [{ id: me, role: 'owner' }], archived: false, createdAt: Date.now() }],
    sections: { teamspace: [], private: [] },
    notifications: [],
    reminders: {},
    analytics: {},
    favorites: [],
    recent: [],
    pages: {},
    files: {},
    history: {},
  };
}

/** Workspace data from a file (any version this app wrote), repaired where needed. Throws on a non-workspace. */
export function normalizeWorkspace(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object' || (data.format && data.format !== FORMAT) || typeof data.pages !== 'object') {
    const error = new Error('format.notWorkspace');
    error.code = 'format.notWorkspace';
    throw error;
  }
  const out = { ...emptyWorkspaceData(), ...data, format: FORMAT, version: VERSION };
  out.members = Array.isArray(data.members) && data.members.length ? data.members : emptyWorkspaceData().members;
  if (!out.members.some((m) => m.id === out.me)) out.me = out.members[0].id;
  for (const m of out.members) m.role = ['owner', 'member', 'guest'].includes(m.role) ? m.role : 'member';
  if (!out.members.some((m) => m.role === 'owner')) out.members.find((m) => m.id === out.me).role = 'owner';
  // Teamspaces (older files had one shared section called "teamspace": it becomes the default teamspace).
  const teamspaces = Array.isArray(data.teamspaces) && data.teamspaces.length ? data.teamspaces : [{ id: 'teamspace', name: '', icon: null, members: out.members.filter((m) => m.role !== 'guest').map((m) => ({ id: m.id, role: m.role === 'owner' ? 'owner' : 'member' })), archived: false, createdAt: out.createdAt }];
  out.teamspaces = teamspaces.map((ts) => ({ id: String(ts.id), name: ts.name ?? '', icon: ts.icon ?? null, description: ts.description ?? '', members: Array.isArray(ts.members) ? ts.members : [], archived: Boolean(ts.archived), createdAt: ts.createdAt ?? Date.now() }));
  out.sections = { private: [...(data.sections?.private ?? [])] };
  for (const ts of out.teamspaces) out.sections[ts.id] = [...(data.sections?.[ts.id] ?? [])];
  out.notifications = Array.isArray(data.notifications) ? data.notifications : [];
  out.reminders = data.reminders && typeof data.reminders === 'object' ? data.reminders : {};
  out.analytics = data.analytics && typeof data.analytics === 'object' ? data.analytics : {};
  out.favorites = [...new Set(data.favorites ?? [])];
  out.recent = [...new Set(data.recent ?? [])];
  out.files = data.files ?? {};
  out.history = data.history ?? {};
  out.pages = {};
  for (const [id, page] of Object.entries(data.pages ?? {})) out.pages[id] = newPage({ ...page, id });
  // Top-level pages that no section lists (a damaged file) come back in Private.
  const listed = new Set(Object.values(out.sections).flat());
  for (const page of Object.values(out.pages)) {
    if (page.parent?.type === 'workspace' && !listed.has(page.id)) {
      if (!out.sections[page.parent.section]) page.parent = { type: 'workspace', section: 'private' };
      out.sections[page.parent.section ?? 'private'].push(page.id);
    }
    if (page.parent?.type === 'page' && !out.pages[page.parent.id]) page.parent = { type: 'workspace', section: 'private' }, out.sections.private.push(page.id);
    if (page.parent?.type === 'database' && !out.pages[page.parent.id]?.database) page.parent = { type: 'workspace', section: 'private' }, out.sections.private.push(page.id);
  }
  for (const key of Object.keys(out.sections)) out.sections[key] = out.sections[key].filter((id, i, list) => out.pages[id] && list.indexOf(id) === i);
  out.favorites = out.favorites.filter((id) => out.pages[id]);
  out.recent = out.recent.filter((id) => out.pages[id]);
  return out;
}

export class Workspace {
  constructor(data = emptyWorkspaceData()) {
    this.data = normalizeWorkspace(data);
    this.undoStack = [];
    this.redoStack = [];
    this.tx = null;
    /** Bumped by every change (views redraw when it moves). */
    this.version = 0;
    /** The pages changed since the last save (for the save state). */
    this.dirty = false;
    this.listeners = new Set();
    /** Minutes between page history snapshots. */
    this.historyMinutes = 10;
  }

  // ───────────────────────── reading

  get pages() { return this.data.pages; }
  /** The member using the app (or the one being previewed with "View as"). */
  get me() { return this.viewAs ?? this.data.me; }
  page(id) { return id ? this.data.pages[id] ?? null : null; }
  member(id) { return this.data.members.find((m) => m.id === id) ?? null; }
  memberName(id) { return this.member(id)?.name ?? ''; }

  /** The page's title, or "Untitled" in the language given. */
  title(id, untitled = 'Untitled') {
    const page = this.page(id);
    return page ? (page.title?.trim() ? page.title : untitled) : '';
  }

  /** Is the page (or one of its ancestors) in the trash? */
  isDeleted(id) {
    let page = this.page(id);
    const seen = new Set();
    while (page && !seen.has(page.id)) {
      if (page.deletedAt) return true;
      seen.add(page.id);
      page = page.parent?.type === 'workspace' ? null : this.page(page.parent?.id);
    }
    return !this.page(id);
  }

  /** The parent page (or database) of a page, null at the top. */
  parentOf(id) {
    const page = this.page(id);
    return page && page.parent?.type !== 'workspace' ? this.page(page.parent.id) : null;
  }

  /** Ancestors from the top down to the page itself. */
  path(id) {
    const out = [];
    const seen = new Set();
    let page = this.page(id);
    while (page && !seen.has(page.id)) {
      out.unshift(page);
      seen.add(page.id);
      page = this.parentOf(page.id);
    }
    return out;
  }

  /** Sub-pages of a page, in the order of its blocks (page and inline database blocks); then any not placed. */
  childPages(id, { includeDeleted = false } = {}) {
    const page = this.page(id);
    if (!page) return [];
    const ids = [];
    walk(page.blocks, (block) => {
      if ((block.type === 'page' || block.type === 'database') && block.props?.pageId) ids.push(block.props.pageId);
    });
    const placed = new Set(ids);
    for (const other of Object.values(this.data.pages)) {
      if (other.parent?.type === 'page' && other.parent.id === id && !placed.has(other.id)) ids.push(other.id);
    }
    return ids.map((x) => this.page(x)).filter((p) => p && p.parent?.type === 'page' && p.parent.id === id && (includeDeleted || !p.deletedAt));
  }

  /** Top-level pages of a section. */
  rootPages(section = 'private') {
    return (this.data.sections[section] ?? []).map((id) => this.page(id)).filter((p) => p && !p.deletedAt);
  }

  /** Rows of a database (pages), in its row order; templates are not rows. */
  rows(dbId, { includeDeleted = false, templates = false } = {}) {
    const db = this.page(dbId);
    if (!db?.database) return [];
    const order = db.database.rowOrder ?? [];
    const pos = new Map(order.map((id, i) => [id, i]));
    return Object.values(this.data.pages)
      .filter((p) => p.parent?.type === 'database' && p.parent.id === dbId && (includeDeleted || !p.deletedAt) && Boolean(p.isTemplate) === templates)
      .sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9) || a.createdAt - b.createdAt);
  }

  databases() {
    return Object.values(this.data.pages).filter((p) => p.database && !this.isDeleted(p.id));
  }

  /** Pages in the trash (the top-most deleted ones), newest first. */
  trash() {
    return Object.values(this.data.pages)
      .filter((p) => p.deletedAt && !(p.parent?.type !== 'workspace' && this.isDeleted(p.parent.id)))
      .sort((a, b) => b.deletedAt - a.deletedAt);
  }

  /** Every page below `id` (sub-pages, inline databases and their rows), not counting itself. */
  descendants(id) {
    const out = [];
    const seen = new Set([id]);
    const visit = (pid) => {
      for (const p of Object.values(this.data.pages)) {
        if (p.parent?.type !== 'workspace' && p.parent?.id === pid && !seen.has(p.id)) {
          seen.add(p.id);
          out.push(p);
          visit(p.id);
        }
      }
    };
    visit(id);
    return out;
  }

  /** Pages that mention or link to `id` (backlinks), with the block text that does. */
  backlinks(id) {
    const out = [];
    for (const page of Object.values(this.data.pages)) {
      if (page.id === id || this.isDeleted(page.id)) continue;
      let hit = null;
      walk(page.blocks, (block) => {
        if (block.type === 'link' && block.props?.pageId === id) { hit = this.title(id); return false; }
        if (linkedPages(block.text).includes(id) || (block.type === 'table' && (block.props.rows ?? []).some((row) => row.some((cell) => linkedPages(cell).includes(id))))) { hit = plainText(block.text); return false; }
        return true;
      });
      if (!hit) {
        for (const value of Object.values(page.props ?? {})) if (typeof value === 'string' && linkedPages(value).includes(id)) hit = plainText(value);
      }
      if (hit != null) out.push({ page, text: hit });
    }
    return out;
  }

  /**
   * Quick find: pages whose title or text contain every word of the query, best first
   * (title matches, then recent edits). Each result carries a snippet around the first match.
   */
  search(query, { limit = 50, includeRows = true } = {}) {
    const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const results = [];
    for (const page of Object.values(this.data.pages)) {
      if (this.isDeleted(page.id) || page.isTemplate) continue;
      if (!includeRows && page.parent?.type === 'database') continue;
      const title = (page.title ?? '').toLowerCase();
      if (!words.length) { results.push({ page, score: page.updatedAt / 1e13, snippet: '' }); continue; }
      const body = `${blocksText(page.blocks)}\n${Object.values(page.props ?? {}).filter((v) => typeof v === 'string').map(plainText).join('\n')}`;
      const lower = body.toLowerCase();
      if (!words.every((w) => title.includes(w) || lower.includes(w))) continue;
      const inTitle = words.filter((w) => title.includes(w)).length;
      const exact = title === words.join(' ') ? 5 : 0;
      const first = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
      const snippet = first == null ? '' : body.slice(Math.max(0, first - 30), first + 90).replace(/\s+/g, ' ').trim();
      results.push({ page, score: exact + inTitle * 2 + (title.startsWith(words[0]) ? 1 : 0) + page.updatedAt / 1e13, snippet });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Counts for the status bar and page info. */
  stats(id) {
    const page = this.page(id);
    if (!page) return { blocks: 0, characters: 0, text: '' };
    const text = blocksText(page.blocks);
    return { blocks: flatten(page.blocks).length, characters: text.replace(/\s/g, '').length, text };
  }

  fileUrl(src) {
    if (!src) return '';
    if (String(src).startsWith('file:')) return this.data.files[String(src).slice(5)]?.data ?? '';
    return String(src);
  }

  // ───────────────────────── changes, undo, redo

  on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  emit(detail) { for (const listener of this.listeners) listener(detail); }

  /**
   * Runs `fn(this)` as one undoable step called `label`. `merge`: a key; steps with the same key
   * less than 1.5 s apart become one (typing). Returns what fn returns.
   */
  change(label, fn, { merge = null, quiet = false, kind = 'edit' } = {}) {
    if (this.tx) {
      // A comment or suggestion inside a larger step keeps the step's (stronger) kind.
      return fn(this);
    }
    const at = Date.now();
    const last = this.undoStack[this.undoStack.length - 1];
    const merging = merge && last?.merge === merge && at - last.at < 1500 && !this.redoStack.length;
    this.tx = { label, kind, before: merging ? last.before : new Map(), meta: merging ? last.meta : null, at, touched: new Set() };
    let result;
    try {
      result = fn(this);
    } catch (error) {
      // A failed step is undone at once (nothing half-done stays).
      this.restore(this.tx.before, this.tx.meta);
      this.tx = null;
      // A step the current member may not make is refused quietly (the UI says why).
      if (error?.code === 'permission') { this.emit({ type: 'denied', label, page: error.page }); return undefined; }
      throw error;
    }
    const tx = this.tx;
    this.tx = null;
    if (!tx.touched.size && !tx.meta && !merging) return result;
    for (const id of tx.touched) {
      const page = this.data.pages[id];
      if (page) { page.updatedAt = at; page.updatedBy = this.me; }
    }
    if (merging) { last.at = at; last.meta = tx.meta; }
    else {
      this.undoStack.push({ label, before: tx.before, meta: tx.meta, merge, at });
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    }
    this.redoStack = [];
    this.version++;
    this.dirty = true;
    if (!quiet) this.emit({ type: 'change', label, kind: tx.kind, pages: [...tx.touched], before: tx.before });
    return result;
  }

  /** Records a page's state before the running step changes it (once per step). */
  touch(id) {
    if (!this.tx) throw new Error('touch outside change()');
    // The permission hook (set by the app from the sharing settings) guards existing pages.
    if (this.permission && this.data.pages[id] && !this.tx.before.has(id) && !this.permission(id, this.tx.kind)) {
      const error = new Error('permission.denied');
      error.code = 'permission';
      error.page = id;
      throw error;
    }
    this.tx.touched.add(id);
    if (!this.tx.before.has(id)) {
      const page = this.data.pages[id];
      this.tx.before.set(id, page ? JSON.stringify(page) : null);
      if (page) this.snapshotHistory(page);
    }
    return this.data.pages[id] ?? null;
  }

  /** Records the workspace-level fields (sections, favorites, name, members) before the step changes them. */
  touchMeta() {
    if (!this.tx) throw new Error('touchMeta outside change()');
    if (!this.tx.meta) this.tx.meta = JSON.stringify(this.metaState());
  }

  metaState() {
    const { sections, favorites, name, icon, members, teamspaces } = this.data;
    return { sections, favorites, name, icon, members, teamspaces };
  }

  restore(pages, meta) {
    for (const [id, json] of pages) {
      if (json == null) delete this.data.pages[id];
      else this.data.pages[id] = JSON.parse(json);
    }
    if (meta) Object.assign(this.data, JSON.parse(meta));
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undoLabel() { return this.undoStack.at(-1)?.label ?? null; }
  redoLabel() { return this.redoStack.at(-1)?.label ?? null; }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return null;
    const now = new Map([...step.before.keys()].map((id) => [id, this.data.pages[id] ? JSON.stringify(this.data.pages[id]) : null]));
    const meta = step.meta ? JSON.stringify(this.metaState()) : null;
    this.restore(step.before, step.meta);
    this.redoStack.push({ ...step, before: now, meta });
    this.version++;
    this.dirty = true;
    this.emit({ type: 'undo', label: step.label, pages: [...step.before.keys()] });
    return step;
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return null;
    const now = new Map([...step.before.keys()].map((id) => [id, this.data.pages[id] ? JSON.stringify(this.data.pages[id]) : null]));
    const meta = step.meta ? JSON.stringify(this.metaState()) : null;
    this.restore(step.before, step.meta);
    this.undoStack.push({ ...step, before: now, meta, merge: null });
    this.version++;
    this.dirty = true;
    this.emit({ type: 'redo', label: step.label, pages: [...step.before.keys()] });
    return step;
  }

  // ───────────────────────── page history (snapshots)

  /** Keeps the page as it was before this edit when the last snapshot is older than historyMinutes. */
  snapshotHistory(page) {
    if (!this.historyMinutes) return;
    const list = this.data.history[page.id] ?? [];
    const last = list[list.length - 1];
    if (last && Date.now() - last.at < this.historyMinutes * 60000) return;
    if (!page.blocks.length && !page.title && !Object.keys(page.props ?? {}).length) return;
    list.push({ at: Date.now(), editedAt: page.updatedAt, by: page.updatedBy, title: page.title, icon: page.icon, blocks: clone(page.blocks), props: clone(page.props) });
    while (list.length > HISTORY_LIMIT) list.shift();
    this.data.history[page.id] = list;
  }

  historyOf(id) {
    return [...(this.data.history[id] ?? [])].reverse();
  }

  restoreVersion(id, at) {
    const version = (this.data.history[id] ?? []).find((v) => v.at === at);
    if (!version) return false;
    this.change('op.restoreVersion', () => {
      const page = this.touch(id);
      page.title = version.title;
      page.icon = version.icon;
      page.blocks = clone(version.blocks);
      page.props = clone(version.props);
    });
    return true;
  }

  // ───────────────────────── page structure

  /**
   * A new page. `parent`: { type: 'workspace', section } | { type: 'page', id } | { type: 'database', id }.
   * Under a page it gets a page block (after `afterBlockId`, else at the end; `blockType` 'database' for an
   * inline database). In a section it goes after `afterPageId` or at the end (or at `index`).
   */
  createPage({ parent = { type: 'workspace', section: 'private' }, title = '', icon = null, cover = null, blocks = null, props = {}, database = null, afterBlockId = null, afterPageId = null, index = null, blockType = 'page', isTemplate = false, fields = {} } = {}) {
    return this.change('op.newPage', () => {
      const page = newPage({ ...fields, title, icon, cover, parent: clone(parent), blocks: blocks ?? [], props, database, isTemplate }, this.me);
      this.touch(page.id);
      this.data.pages[page.id] = page;
      if (parent.type === 'workspace') {
        this.touchMeta();
        const list = this.data.sections[parent.section ?? 'private'];
        const at = index ?? (afterPageId ? list.indexOf(afterPageId) + 1 : list.length);
        list.splice(at <= 0 && afterPageId ? list.length : at, 0, page.id);
      } else if (parent.type === 'page') {
        const host = this.touch(parent.id);
        const block = createBlock(blockType, '', { pageId: page.id });
        if (afterBlockId && findBlock(host.blocks, afterBlockId)) {
          const at = findBlock(host.blocks, afterBlockId);
          // An empty line where the page goes is replaced by it.
          if (at.block.type === 'text' && !plainText(at.block.text).trim() && !at.block.children?.length) at.list.splice(at.index, 1, block);
          else at.list.splice(at.index + 1, 0, block);
        } else if (index != null) host.blocks.splice(index, 0, block);
        else host.blocks.push(block);
      } else if (parent.type === 'database') {
        const db = this.touch(parent.id);
        const order = db.database.rowOrder ??= [];
        const at = index ?? (afterPageId ? order.indexOf(afterPageId) + 1 : order.length);
        order.splice(Math.max(0, at), 0, page.id);
        if (!isTemplate) this.assignAutoValues(db, page);
      }
      return page;
    });
  }

  /** Unique ID properties number new rows. */
  assignAutoValues(db, row) {
    for (const prop of Object.values(db.database.properties ?? {})) {
      if (prop.type === 'unique_id' && row.props[prop.id] == null) {
        prop.next = (prop.next ?? 1);
        row.props[prop.id] = prop.next;
        prop.next += 1;
      }
    }
  }

  /** Where a page is listed: its section list, its parent's page block, or its database's row order. */
  detach(id) {
    const page = this.page(id);
    if (!page) return null;
    const parent = page.parent ?? { type: 'workspace', section: 'private' };
    if (parent.type === 'workspace') {
      this.touchMeta();
      const list = this.data.sections[parent.section ?? 'private'] ?? [];
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1);
      return { ...parent, index: at };
    }
    if (parent.type === 'page') {
      const host = this.touch(parent.id);
      let where = null;
      if (host) {
        walk(host.blocks, (block, list, index) => {
          if ((block.type === 'page' || block.type === 'database') && block.props?.pageId === id) { where = { blockType: block.type, index }; list.splice(index, 1); return false; }
          return true;
        });
      }
      return { ...parent, ...(where ?? {}) };
    }
    return { ...parent };
  }

  /** Puts a page under a new parent (sidebar drag, "Move to"). Refuses to move a page into itself. */
  movePage(id, parent, { index = null, afterPageId = null, afterBlockId = null } = {}) {
    if (parent.type !== 'workspace' && (parent.id === id || this.descendants(id).some((p) => p.id === parent.id))) return false;
    this.change('op.movePage', () => {
      const page = this.touch(id);
      const wasDatabase = page.parent?.type === 'database';
      const blockType = page.database?.inline ? 'database' : 'page';
      this.detach(id);
      if (wasDatabase && parent.type !== 'database') {
        const db = this.touch(page.parent.id);
        db.database.rowOrder = (db.database.rowOrder ?? []).filter((x) => x !== id);
      }
      page.parent = clone(parent);
      if (parent.type === 'workspace') {
        if (page.database?.inline) page.database.inline = false;
        this.touchMeta();
        const list = this.data.sections[parent.section ?? 'private'];
        const at = index ?? (afterPageId ? list.indexOf(afterPageId) + 1 : list.length);
        list.splice(Math.max(0, Math.min(list.length, at)), 0, id);
      } else if (parent.type === 'page') {
        const host = this.touch(parent.id);
        const block = createBlock(blockType, '', { pageId: id });
        const at = afterBlockId ? findBlock(host.blocks, afterBlockId) : null;
        if (at) at.list.splice(at.index + 1, 0, block);
        else if (index != null) host.blocks.splice(Math.max(0, Math.min(host.blocks.length, index)), 0, block);
        else host.blocks.push(block);
      } else if (parent.type === 'database') {
        const db = this.touch(parent.id);
        const order = (db.database.rowOrder ??= []).filter((x) => x !== id);
        const at = index ?? (afterPageId ? order.indexOf(afterPageId) + 1 : order.length);
        order.splice(Math.max(0, Math.min(order.length, at)), 0, id);
        db.database.rowOrder = order;
      }
    });
    return true;
  }

  /** Moves a page to the trash (it and everything under it). */
  deletePage(id) {
    const page = this.page(id);
    if (!page || page.deletedAt) return false;
    this.change('op.deletePage', () => {
      const p = this.touch(id);
      p.deletedFrom = this.detach(id);
      p.deletedAt = Date.now();
      if (this.data.favorites.includes(id)) { this.touchMeta(); this.data.favorites = this.data.favorites.filter((x) => x !== id); }
    });
    return true;
  }

  /** Restores a page from the trash to where it was (its parent's end, or Private when that is gone). */
  restorePage(id) {
    const page = this.page(id);
    if (!page?.deletedAt) return false;
    this.change('op.restorePage', () => {
      const p = this.touch(id);
      delete p.deletedAt;
      const from = p.deletedFrom ?? p.parent;
      delete p.deletedFrom;
      if (p.parent?.type === 'page' && this.page(p.parent.id) && !this.isDeleted(p.parent.id)) {
        const host = this.touch(p.parent.id);
        const block = createBlock(from?.blockType ?? (p.database?.inline ? 'database' : 'page'), '', { pageId: id });
        host.blocks.splice(Math.min(host.blocks.length, from?.index ?? host.blocks.length), 0, block);
      } else if (p.parent?.type === 'database' && this.page(p.parent.id) && !this.isDeleted(p.parent.id)) {
        // Rows keep their place in the row order.
      } else {
        this.touchMeta();
        const section = p.parent?.type === 'workspace' && this.data.sections[p.parent.section] ? p.parent.section ?? 'private' : 'private';
        if (p.database?.inline) p.database.inline = false;
        p.parent = { type: 'workspace', section };
        const list = this.data.sections[section];
        list.splice(Math.min(list.length, from?.index ?? list.length), 0, id);
      }
    });
    return true;
  }

  /** Deletes a page from the trash for good (with everything under it, and its history). */
  destroyPage(id) {
    const page = this.page(id);
    if (!page) return false;
    this.change('op.destroyPage', () => {
      for (const p of [page, ...this.descendants(id)]) {
        this.touch(p.id);
        delete this.data.pages[p.id];
        delete this.data.history[p.id];
      }
      this.touchMeta();
      for (const key of Object.keys(this.data.sections)) this.data.sections[key] = this.data.sections[key].filter((x) => this.data.pages[x]);
      this.data.favorites = this.data.favorites.filter((x) => this.data.pages[x]);
      this.data.recent = this.data.recent.filter((x) => this.data.pages[x]);
    });
    return true;
  }

  emptyTrash() {
    const items = this.trash();
    if (!items.length) return 0;
    this.change('op.emptyTrash', () => { for (const page of items) this.destroyPage(page.id); });
    return items.length;
  }

  /** A copy of a page with everything under it (new ids; links inside the copy point inside it). */
  duplicatePage(id, { title = null, parent = null } = {}) {
    const page = this.page(id);
    if (!page) return null;
    return this.change('op.duplicatePage', () => {
      const map = new Map();
      const all = [page, ...this.descendants(id).filter((p) => !p.deletedAt)];
      for (const p of all) map.set(p.id, newId());
      const blockMap = new Map();
      const remap = (json) => json.replace(/"(pageId|id)":"([a-z0-9]+)"|data-page=\\"([a-z0-9]+)\\"|page:([a-z0-9]+)/g, (m, key, a, b, c) => {
        const old = a ?? b ?? c;
        const next = map.get(old);
        if (!next) return m;
        if (a) return `"${key}":"${next}"`;
        if (b) return `data-page=\\"${next}\\"`;
        return `page:${next}`;
      });
      let copyRoot = null;
      for (const p of all) {
        const copy = JSON.parse(remap(JSON.stringify({ ...p, id: map.get(p.id) })));
        copy.blocks = cloneBlocks(copy.blocks, blockMap);
        copy.comments = [];
        copy.createdAt = copy.updatedAt = Date.now();
        delete copy.deletedAt;
        if (p.id === id) {
          copy.title = title ?? copy.title;
          copy.parent = clone(parent ?? p.parent);
          copyRoot = copy;
        } else if (copy.parent?.id && map.has(p.parent.id)) {
          copy.parent = { ...copy.parent, id: map.get(p.parent.id) };
        }
        if (copy.database?.rowOrder) copy.database.rowOrder = copy.database.rowOrder.map((x) => map.get(x)).filter(Boolean);
        this.touch(copy.id);
        this.data.pages[copy.id] = copy;
      }
      // Relations inside the copy point at the copied rows.
      for (const p of all) {
        const copy = this.data.pages[map.get(p.id)];
        for (const [key, value] of Object.entries(copy.props ?? {})) {
          if (Array.isArray(value) && value.every((x) => typeof x === 'string')) copy.props[key] = value.map((x) => map.get(x) ?? x);
        }
      }
      const target = copyRoot.parent;
      if (target.type === 'workspace') {
        this.touchMeta();
        const list = this.data.sections[target.section ?? 'private'];
        const at = list.indexOf(id);
        list.splice(at >= 0 ? at + 1 : list.length, 0, copyRoot.id);
      } else if (target.type === 'page') {
        const host = this.touch(target.id);
        const block = createBlock(copyRoot.database?.inline ? 'database' : 'page', '', { pageId: copyRoot.id });
        let placed = false;
        walk(host.blocks, (b, list, index) => {
          if (b.props?.pageId === id) { list.splice(index + 1, 0, block); placed = true; return false; }
          return true;
        });
        if (!placed) host.blocks.push(block);
      } else if (target.type === 'database') {
        const db = this.touch(target.id);
        const order = db.database.rowOrder ?? [];
        const at = order.indexOf(id);
        order.splice(at >= 0 ? at + 1 : order.length, 0, copyRoot.id);
        this.assignAutoValues(db, copyRoot);
      }
      return copyRoot;
    });
  }

  /** Changes page fields (title, icon, cover, font, smallText, fullWidth, locked …). */
  updatePage(id, patch, { label = 'op.editPage', merge = null, kind = 'edit' } = {}) {
    return this.change(label, () => {
      const page = this.touch(id);
      if (!page) return null;
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete page[key];
        else page[key] = key === 'title' ? String(value ?? '').replace(/[\r\n]+/g, ' ') : value;
      }
      return page;
    }, { merge, kind });
  }

  setBlocks(id, blocks, { label = 'op.edit', merge = null } = {}) {
    return this.change(label, () => {
      const page = this.touch(id);
      page.blocks = blocks;
      return page;
    }, { merge });
  }

  /** Edits blocks of a page in place: fn(page) changes page.blocks. */
  editBlocks(id, label, fn, { merge = null, kind = 'edit' } = {}) {
    return this.change(label, () => fn(this.touch(id)), { merge, kind });
  }

  toggleFavorite(id) {
    this.change('op.favorite', () => {
      this.touchMeta();
      const list = this.data.favorites;
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1); else list.push(id);
    });
    return this.data.favorites.includes(id);
  }

  isFavorite(id) { return this.data.favorites.includes(id); }

  /** Reorders favorites (sidebar drag). */
  moveFavorite(id, index) {
    this.change('op.favorite', () => {
      this.touchMeta();
      const list = this.data.favorites.filter((x) => x !== id);
      list.splice(Math.max(0, Math.min(list.length, index)), 0, id);
      this.data.favorites = list;
    });
  }

  /** Remembers a visit (not undoable, not a change of the content). */
  visit(id) {
    if (!this.page(id)) return;
    this.data.recent = [id, ...this.data.recent.filter((x) => x !== id)].slice(0, RECENT_LIMIT);
    this.dirty = true;
  }

  renameWorkspace(name, icon) {
    this.change('op.workspace', () => {
      this.touchMeta();
      if (name != null) this.data.name = String(name).trim() || this.data.name;
      if (icon !== undefined) this.data.icon = icon;
    });
  }

  addMember(name) {
    return this.change('op.members', () => {
      this.touchMeta();
      const member = { id: newId(), name: String(name ?? '').trim() || '?', color: MEMBER_COLORS[this.data.members.length % MEMBER_COLORS.length], role: 'member' };
      this.data.members = [...this.data.members, member];
      return member;
    });
  }

  updateMember(id, patch) {
    this.change('op.members', () => {
      this.touchMeta();
      this.data.members = this.data.members.map((m) => (m.id === id ? { ...m, ...patch } : m));
    });
  }

  removeMember(id) {
    if (id === this.me) return false;
    this.change('op.members', () => {
      this.touchMeta();
      this.data.members = this.data.members.filter((m) => m.id !== id);
    });
    return true;
  }

  // ───────────────────────── comments

  addComment(pageId, { blockId = null, text, parentId = null }) {
    return this.change('op.comment', () => {
      const page = this.touch(pageId);
      const comment = { id: newId(), text: sanitizeInline(text), author: this.me, at: Date.now() };
      if (parentId) {
        const thread = page.comments.find((c) => c.id === parentId);
        if (!thread) return null;
        (thread.replies ??= []).push(comment);
        return comment;
      }
      page.comments.push({ ...comment, blockId, resolved: false, replies: [] });
      return comment;
    }, { kind: 'comment' });
  }

  resolveComment(pageId, id, resolved = true) {
    this.change('op.comment', () => {
      const page = this.touch(pageId);
      const thread = page.comments.find((c) => c.id === id);
      if (thread) thread.resolved = resolved;
    }, { kind: 'comment' });
  }

  deleteComment(pageId, id) {
    this.change('op.comment', () => {
      const page = this.touch(pageId);
      page.comments = page.comments.filter((c) => c.id !== id).map((c) => ({ ...c, replies: (c.replies ?? []).filter((r) => r.id !== id) }));
    }, { kind: 'comment' });
  }

  editComment(pageId, id, text) {
    this.change('op.comment', () => {
      const page = this.touch(pageId);
      for (const c of page.comments) {
        if (c.id === id) c.text = sanitizeInline(text), c.editedAt = Date.now();
        for (const r of c.replies ?? []) if (r.id === id) r.text = sanitizeInline(text), r.editedAt = Date.now();
      }
    }, { kind: 'comment' });
  }

  // ───────────────────────── files

  /** Keeps an uploaded file (a data URL) and returns its "file:<id>" reference. */
  addFile({ name, type, size, data }) {
    const id = newId(16);
    this.data.files[id] = { name: String(name ?? 'file'), type: String(type ?? ''), size: Number(size) || String(data ?? '').length, data: String(data ?? '') };
    this.dirty = true;
    return `file:${id}`;
  }

  fileInfo(src) {
    return String(src ?? '').startsWith('file:') ? this.data.files[String(src).slice(5)] ?? null : null;
  }

  /** Drops files no page, page history or undo step uses any more. Returns how many went. */
  pruneFiles() {
    const used = new Set();
    const scan = (text) => { for (const match of String(text).matchAll(/file:([a-z0-9]{16})/g)) used.add(match[1]); };
    scan(JSON.stringify(this.data.pages));
    scan(JSON.stringify(this.data.history));
    for (const step of [...this.undoStack, ...this.redoStack]) for (const json of step.before.values()) if (json) scan(json);
    let removed = 0;
    for (const id of Object.keys(this.data.files)) if (!used.has(id)) { delete this.data.files[id]; removed++; }
    return removed;
  }

  // ───────────────────────── saving

  serialize({ pretty = false } = {}) {
    this.pruneFiles();
    return JSON.stringify(this.data, null, pretty ? 1 : 0);
  }

  static load(text) {
    return new Workspace(normalizeWorkspace(text));
  }
}

/** Page and inline database blocks that point at pages which are gone (after an undo or a damaged file) are left alone by the view; this lists them. */
export function danglingBlocks(ws, page) {
  const out = [];
  walk(page.blocks, (block) => {
    if ((block.type === 'page' || block.type === 'database' || block.type === 'link') && !ws.page(block.props?.pageId)) out.push(block.id);
  });
  return out;
}
