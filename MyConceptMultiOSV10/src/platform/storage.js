// Where the workspace lives, and keeping it there.
//
//   desktop → a database (Settings › Database): SQLite3 by default (Documents/MyConcept/workspace.db),
//             or MySQL, MariaDB, PostgreSQL, SQL Server (src-tauri/src/db.rs). One row per page:
//             a save sends only the pages, files and workspace fields that changed since the last one.
//             Every few seconds it asks for what other windows / people wrote (live sync) and says who
//             else is here (presence).
//   web     → the browser's IndexedDB (the whole workspace as one JSON text).
//
// Personal things — which member "I" am, favourites, recently visited — are kept per workspace in this
// computer's localStorage, so people sharing a database do not overwrite each other's.
import * as native from './native.js';
import { idbGet, idbSet } from './idb.js';
import { dbConfig, dbDescribe } from '../domain/settings.js';
import { Workspace, normalizeWorkspace } from '../domain/workspace.js';
import { newId } from '../domain/ids.js';

export const WEB_WORKSPACE_KEY = 'workspace';
/** Workspace fields stored with the workspace (shared by everybody who opens it). */
export const SHARED_META = ['format', 'version', 'name', 'icon', 'language', 'createdAt', 'members', 'teamspaces', 'sections', 'notifications', 'reminders', 'analytics'];
/** Top-level workspace fields that are rows of their own (or the row key), not workspace fields. */
export const NOT_META = ['id', 'pages', 'files', 'history'];
/** Lists of { id } that two people may add to at once: merged by id instead of replaced. */
export const MERGED_LISTS = ['notifications'];
/** Fields that belong to the person at this computer. */
export const PERSONAL_META = ['me', 'favorites', 'recent'];

const personalKey = (id) => `myconcept.personal.${id}.v1`;

export function loadPersonal(id, storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem(personalKey(id)) ?? 'null'); } catch { return null; }
}

export function storePersonal(data, storage = globalThis.localStorage) {
  if (!data?.id) return;
  try { storage?.setItem(personalKey(data.id), JSON.stringify(Object.fromEntries(PERSONAL_META.map((k) => [k, data[k]])))); } catch { /* storage full */ }
}

/** The workspace fields saved with the workspace row (personal ones go along for a first opener). */
export function metaOf(data) {
  // Every top-level field (also ones added later: teamspaces, reminders, analytics, …), in a fixed order.
  return Object.fromEntries(Object.keys(data).filter((k) => !NOT_META.includes(k) && data[k] !== undefined).sort().map((k) => [k, data[k]]));
}

/** Workspace data from a database load (pages, files and history from their rows). */
export function assemble(loaded, personal = null) {
  let meta = {};
  try { meta = JSON.parse(loaded.meta || '{}') ?? {}; } catch { meta = {}; }
  const data = { ...meta, id: loaded.id, name: loaded.name || meta.name, pages: {}, files: {}, history: {} };
  for (const row of loaded.pages ?? []) {
    try {
      data.pages[row.id] = JSON.parse(row.data);
      const history = row.history ? JSON.parse(row.history) : [];
      if (Array.isArray(history) && history.length) data.history[row.id] = history;
    } catch { /* a damaged row is skipped, the rest opens */ }
  }
  for (const file of loaded.files ?? []) data.files[file.id] = { name: file.name, type: file.mime, size: file.size, data: file.data };
  if (personal) {
    for (const key of PERSONAL_META) if (personal[key] !== undefined) data[key] = personal[key];
  }
  return normalizeWorkspace(data);
}

export const pageRow = (data, id) => ({ id, title: String(data.pages[id]?.title ?? ''), data: JSON.stringify(data.pages[id]), history: JSON.stringify(data.history?.[id] ?? []), deleted: false, revision: 0 });
export const fileRow = (data, id) => { const f = data.files[id]; return { id, name: String(f?.name ?? ''), mime: String(f?.type ?? ''), size: Number(f?.size) || 0, data: String(f?.data ?? ''), deleted: false }; };

/**
 * Follows a workspace's changes so a save can send only what changed. Remote changes (sync) are
 * not changes of ours.
 */
export class ChangeTracker {
  constructor(ws) {
    this.ws = ws;
    this.dirty = new Set();
    this.full = true;
    this.lastMeta = null;
    this.savedFiles = new Set();
    this.off = ws.on((event) => {
      if (event.type === 'remote' || !Array.isArray(event.pages)) return;
      for (const id of event.pages) this.dirty.add(id);
    });
  }

  /** After a full load from the database: nothing is pending. */
  loaded() {
    this.full = false;
    this.dirty.clear();
    this.lastMeta = JSON.stringify(metaOf(this.ws.data));
    this.savedFiles = new Set(Object.keys(this.ws.data.files));
  }

  /** Everything goes in the next save (new database, switch, migration). */
  markAll() { this.full = true; }

  /** The save request for what changed, or null when nothing did. Takes the pending set. */
  take(client) {
    const data = this.ws.data;
    this.ws.pruneFiles();
    const meta = JSON.stringify(metaOf(data));
    const fileIds = new Set(Object.keys(data.files));
    const request = { id: data.id, name: String(data.name ?? ''), client, full: this.full, meta: null, pages: [], deleted: [], files: [], deletedFiles: [] };
    if (this.full) {
      request.meta = meta;
      request.pages = Object.keys(data.pages).map((id) => pageRow(data, id));
      request.files = [...fileIds].map((id) => fileRow(data, id));
    } else {
      if (meta !== this.lastMeta) request.meta = meta;
      for (const id of this.dirty) {
        if (data.pages[id]) request.pages.push(pageRow(data, id));
        else request.deleted.push(id);
      }
      for (const id of fileIds) if (!this.savedFiles.has(id)) request.files.push(fileRow(data, id));
      for (const id of this.savedFiles) if (!fileIds.has(id)) request.deletedFiles.push(id);
    }
    if (!request.full && request.meta == null && !request.pages.length && !request.deleted.length && !request.files.length && !request.deletedFiles.length) return null;
    const taken = { dirty: [...this.dirty], full: this.full, meta, fileIds };
    this.dirty.clear();
    this.full = false;
    request.taken = taken;
    return request;
  }

  /** The save went through. */
  committed(request) {
    this.lastMeta = request.taken.meta;
    this.savedFiles = request.taken.fileIds;
  }

  /** The save failed: what it held is pending again. */
  failed(request) {
    for (const id of request.taken.dirty) this.dirty.add(id);
    if (request.taken.full) this.full = true;
  }

  dispose() { this.off?.(); }
}

/** Two lists of { id } items as one: `mine` first and winning for the same id, newest first by `at`. */
export function mergeById(mine, theirs) {
  const out = new Map();
  for (const item of Array.isArray(theirs) ? theirs : []) if (item?.id) out.set(item.id, item);
  for (const item of Array.isArray(mine) ? mine : []) if (item?.id) out.set(item.id, item);
  return [...out.values()].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, 500);
}

/**
 * Applies another client's changes to the open workspace. A page changed here too and not saved yet
 * keeps our version (it is saved next, last writer wins) and the other version goes into its page history.
 * Returns { pages: [ids changed], conflicts: [ids] }.
 */
export function applyRemote(ws, changes, tracker = null) {
  const data = ws.data;
  const changed = [];
  const conflicts = [];
  for (const row of changes.pages ?? []) {
    const mine = tracker?.dirty.has(row.id);
    if (row.deleted) {
      if (!data.pages[row.id]) continue;
      if (mine) { conflicts.push(row.id); continue; }
      delete data.pages[row.id];
      delete data.history[row.id];
      changed.push(row.id);
      continue;
    }
    let page;
    try { page = JSON.parse(row.data); } catch { continue; }
    if (mine && data.pages[row.id]) {
      const list = data.history[row.id] ?? [];
      list.push({ at: Date.now(), editedAt: page.updatedAt, by: page.updatedBy, title: page.title, icon: page.icon, blocks: page.blocks, props: page.props, remote: true });
      data.history[row.id] = list;
      conflicts.push(row.id);
      continue;
    }
    data.pages[row.id] = page;
    try { const history = JSON.parse(row.history || '[]'); if (Array.isArray(history)) data.history[row.id] = history; } catch { /* keep ours */ }
    changed.push(row.id);
  }
  for (const file of changes.files ?? []) {
    if (file.deleted) delete data.files[file.id];
    else data.files[file.id] = { name: file.name, type: file.mime, size: file.size, data: file.data };
    if (tracker) { if (file.deleted) tracker.savedFiles.delete(file.id); else tracker.savedFiles.add(file.id); }
  }
  let metaChanged = false;
  if (changes.meta) {
    try {
      const meta = JSON.parse(changes.meta);
      // Workspace fields changed here and not saved yet stay ours (they go in the next save); the
      // inbox is merged by notification id (ours win for the same id: read / archived flags).
      let saved = {};
      try { saved = tracker?.lastMeta ? JSON.parse(tracker.lastMeta) : {}; } catch { saved = {}; }
      const pending = (key) => Boolean(tracker) && JSON.stringify(data[key] ?? null) !== JSON.stringify(saved[key] ?? null);
      const shared = Object.keys(meta).filter((k) => !NOT_META.includes(k) && !PERSONAL_META.includes(k));
      for (const key of shared) {
        if (meta[key] === undefined) continue;
        if (MERGED_LISTS.includes(key) && pending(key)) data[key] = mergeById(data[key], meta[key]);
        else if (!pending(key)) data[key] = meta[key];
      }
      if (changes.name && !pending('name')) data.name = changes.name;
      metaChanged = true;
      if (tracker) {
        // What the database now holds (shared fields) with this computer's personal ones as they were.
        const stored = { ...saved };
        for (const key of shared) if (meta[key] !== undefined) stored[key] = meta[key];
        if (changes.name) stored.name = changes.name;
        tracker.lastMeta = JSON.stringify(metaOf(stored));
      }
    } catch { /* ignore a damaged meta */ }
  }
  if (changed.length || metaChanged || (changes.files ?? []).length) {
    // Undo steps that would put back an older copy of a page someone else changed are dropped.
    const touched = new Set(changed);
    const keep = (step) => ![...step.before.keys()].some((id) => touched.has(id));
    ws.undoStack = ws.undoStack.filter(keep);
    ws.redoStack = ws.redoStack.filter(keep);
    // Top-level pages that arrived are listed in their section (the meta may come later).
    for (const id of changed) {
      const page = data.pages[id];
      if (page?.parent?.type === 'workspace') {
        const list = data.sections[page.parent.section ?? 'private'] ?? (data.sections[page.parent.section ?? 'private'] = []);
        if (!list.includes(id)) list.push(id);
      }
    }
    ws.version++;
    ws.emit({ type: 'remote', pages: changed, conflicts });
  }
  return { pages: changed, conflicts, meta: metaChanged };
}

export class Storage {
  /**
   * settings(): the live settings; password(): this run's database password; client: this window's id.
   */
  constructor({ settings, password = () => '', desktop = native.isDesktop(), client = newId(10) } = {}) {
    this.settings = settings;
    this.password = password;
    this.desktop = desktop;
    this.client = client;
    this.tracker = null;
    this.since = 0;
    this.defaultFileCache = null;
    this.running = null;
    this.active = null;
  }

  /** The settings of the database the open workspace lives in: those of the last connect (editing
   * Settings › Database does not move the workspace until Connect / Move). */
  activeSettings() { return this.active ?? this.settings(); }

  /** Makes `settings` (a snapshot) the database in use; null follows the live settings again. */
  useSettings(settings) { this.active = settings ? { ...settings } : null; }

  async defaultFile() {
    if (!this.desktop) return null;
    this.defaultFileCache ??= await native.dbDefaultFile();
    return this.defaultFileCache;
  }

  async config(settings = this.activeSettings()) {
    return dbConfig(settings, { password: this.password(), defaultFile: await this.defaultFile() });
  }

  async describe(settings = this.activeSettings()) {
    return this.desktop ? dbDescribe(settings, await this.defaultFile()) : 'IndexedDB';
  }

  /** Starts following `ws` (after it was loaded from, or fully written to, the storage). */
  attach(ws, { loaded = true, revision = 0 } = {}) {
    this.tracker?.dispose();
    if (!ws.data.id) ws.data.id = newId();
    this.tracker = new ChangeTracker(ws);
    if (loaded) this.tracker.loaded(); else this.tracker.markAll();
    this.since = revision;
    this.ws = ws;
  }

  /** Workspaces in the configured database (desktop). */
  async list(settings) {
    return native.dbListWorkspaces(await this.config(settings));
  }

  /** Opens a workspace: the one asked for, else the last one, else the newest one; null when the database has none. */
  async open(id = null) {
    if (!this.desktop) {
      const text = await idbGet(WEB_WORKSPACE_KEY);
      if (!text) return null;
      const ws = Workspace.load(text);
      if (!ws.data.id) ws.data.id = newId();
      this.attach(ws);
      return ws;
    }
    const config = await this.config();
    let target = id ?? this.activeSettings().dbWorkspace;
    let loaded = target ? await native.dbLoadWorkspace(config, target) : null;
    if (!loaded) {
      const list = await native.dbListWorkspaces(config);
      if (!list.length) return null;
      loaded = await native.dbLoadWorkspace(config, list[0].id);
      if (!loaded) return null;
    }
    const ws = new Workspace(assemble(loaded, loadPersonal(loaded.id)));
    ws.data.id = loaded.id;
    this.attach(ws, { loaded: true, revision: loaded.revision });
    return ws;
  }

  /** Writes what changed. Returns true when everything is stored. */
  async save(ws = this.ws) {
    if (!ws) return true;
    storePersonal(ws.data);
    if (!this.desktop) {
      await idbSet(WEB_WORKSPACE_KEY, ws.serialize());
      return true;
    }
    if (this.running) await this.running.catch(() => {});
    const request = this.tracker.take(this.client);
    if (!request) return true;
    const { taken, ...body } = request;
    const run = (async () => {
      try {
        await native.dbSaveWorkspace(await this.config(), body);
        this.tracker.committed(request);
        return true;
      } catch (error) {
        this.tracker.failed(request);
        throw error;
      }
    })();
    void taken;
    this.running = run;
    try { return await run; } finally { if (this.running === run) this.running = null; }
  }

  /** Writes the whole workspace (a new database, a switch, a migration, a restore). */
  async saveAll(ws = this.ws) {
    this.tracker?.markAll();
    return this.save(ws);
  }

  /** Other clients' changes since the last look, applied to the open workspace. */
  async poll(ws = this.ws) {
    if (!this.desktop || !ws) return null;
    const changes = await native.dbChangesSince(await this.config(), ws.data.id, this.since, this.client);
    if (changes.gone) return { gone: true, pages: [], conflicts: [] };
    const result = applyRemote(ws, changes, this.tracker);
    this.since = Math.max(this.since, changes.revision);
    return result;
  }

  /** Says where this person is; returns the others here: [{ member, name, color, page }]. */
  async presence(ws, page = '') {
    if (!this.desktop || !ws) return [];
    const me = ws.member(ws.data.me) ?? {};
    return native.dbPresence(await this.config(), { workspace: ws.data.id, client: this.client, member: ws.data.me ?? '', name: me.name ?? '', color: me.color ?? '', page: page ?? '', seen: 0 });
  }

  async leave(ws = this.ws) {
    if (!this.desktop || !ws) return;
    await native.dbLeave(await this.config(), ws.data.id, this.client).catch(() => {});
  }

  async remove(id, settings) {
    return native.dbDeleteWorkspace(await this.config(settings), id);
  }

  /** Copies a workspace into the database named by `settings` (Move to this database, import). */
  async copyTo(ws, settings, { newIdentity = false } = {}) {
    const data = normalizeWorkspace(JSON.parse(ws.serialize()));
    data.id = newIdentity || !ws.data.id ? newId() : ws.data.id;
    const copy = new Workspace(data);
    copy.data.id = data.id;
    const tracker = new ChangeTracker(copy);
    tracker.markAll();
    const request = tracker.take(this.client);
    const { taken, ...body } = request;
    void taken;
    await native.dbSaveWorkspace(await this.config(settings), body);
    tracker.dispose();
    return copy.data.id;
  }
}
