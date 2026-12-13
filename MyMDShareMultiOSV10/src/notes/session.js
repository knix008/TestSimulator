// One open vault: its files, the metadata index, and every change to them.
//
// All notes are read when the vault opens (the index answers backlinks, tags, search and embeds
// without waiting); canvases are read on demand. Writes go to the vault and the index together.
// Renaming or moving a note rewrites the links to it in every other note (Settings › Files).
import { moveItemIcons } from '../domain/iconsets.js';
import { VaultIndex, updateLinks } from '../domain/vaultindex.js';
import { basename, cleanName, dirname, extname, isCanvas, isNote, join, normalize, stem, uniquePath, relativePath } from '../domain/paths.js';
import { formatDate, applyTemplate } from '../domain/dates.js';
import { CONFIG_DIR } from '../platform/vault.js';

/** How many notes are read at the same time while a vault opens. */
const READ_BATCH = 24;

export class VaultSession {
  /**
   * vault: a DesktopVault / FolderVault / BrowserVault. settings(): the app settings (read when needed).
   * events: { changed(paths, kind), progress(done, total) }
   */
  constructor(vault, { settings, events = {} } = {}) {
    this.vault = vault;
    this.settings = settings ?? (() => ({}));
    this.events = events;
    this.index = new VaultIndex();
    this.urls = new Map();
    /** Writes this app made itself (the watcher reports them too): path → time. */
    this.ownWrites = new Map();
    this.config = { bookmarks: [], workspaces: {}, graph: null, app: {} };
  }

  get name() { return this.vault.name; }
  get id() { return this.vault.id; }

  async load() {
    const entries = (await this.vault.open()) ?? (await this.vault.list());
    this.index.setEntries(entries);
    const notes = entries.filter((e) => !e.dir && isNote(e.path));
    let done = 0;
    for (let i = 0; i < notes.length; i += READ_BATCH) {
      await Promise.all(notes.slice(i, i + READ_BATCH).map(async (e) => {
        try { this.index.setText(e.path, await this.vault.read(e.path)); } catch { this.index.setText(e.path, ''); }
      }));
      done = Math.min(notes.length, i + READ_BATCH);
      this.events.progress?.(done, notes.length);
    }
    this.index.version++;
    const [bookmarks, workspaces, graph, app] = await Promise.all([
      this.vault.readConfig('bookmarks', null), this.vault.readConfig('workspaces', null), this.vault.readConfig('graph', null), this.vault.readConfig('app', null),
    ]);
    this.config.bookmarks = Array.isArray(bookmarks?.items) ? bookmarks.items : [];
    this.config.workspaces = workspaces && typeof workspaces === 'object' ? workspaces : {};
    this.config.graph = graph && typeof graph === 'object' ? graph : null;
    this.config.app = app && typeof app === 'object' ? app : {};
    return this;
  }

  saveConfig(name) {
    const value = name === 'bookmarks' ? { items: this.config.bookmarks } : this.config[name];
    return this.vault.writeConfig(name, value).catch(() => {});
  }

  // ───────────────────────── reading

  exists(path) { return this.index.exists(path); }
  text(path) { return this.index.texts.get(path) ?? null; }

  async read(path) {
    if (isNote(path) && this.index.texts.has(path)) return this.index.texts.get(path);
    const text = await this.vault.read(path);
    if (isNote(path)) this.index.setText(path, text);
    return text;
  }

  async url(path) {
    const entry = this.index.files.get(path);
    const key = `${path}@${entry?.mtime ?? 0}`;
    if (!this.urls.has(key)) this.urls.set(key, this.vault.url(path));
    return this.urls.get(key);
  }

  // ───────────────────────── writing

  markOwn(path) { this.ownWrites.set(path, Date.now()); }
  isOwn(path) { const at = this.ownWrites.get(path); return at != null && Date.now() - at < 2500; }

  async write(path, text) {
    this.markOwn(path);
    await this.vault.write(path, text);
    const known = this.index.files.get(path);
    const entry = { path, dir: false, size: new Blob([text]).size, mtime: Date.now(), ctime: known?.ctime ?? Date.now() };
    if (!known) await this.ensureFolders(dirname(path));
    this.index.files.set(path, entry);
    if (!known) this.index.rebuildNames();
    if (isNote(path)) this.index.setText(path, text);
    this.events.changed?.([path], known ? 'modify' : 'create');
    return entry;
  }

  async writeBinary(path, bytes) {
    this.markOwn(path);
    await this.ensureFolders(dirname(path));
    await this.vault.writeBinary(path, bytes);
    this.index.addEntry({ path, dir: false, size: bytes.length, mtime: Date.now(), ctime: Date.now() });
    this.events.changed?.([path], 'create');
    return path;
  }

  async ensureFolders(folder) {
    if (!folder) return;
    const parts = folder.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/');
      if (!this.index.files.has(path)) {
        await this.vault.mkdir(path).catch(() => {});
        this.index.files.set(path, { path, dir: true, size: 0, mtime: Date.now(), ctime: Date.now() });
      }
    }
  }

  taken(path) { return this.index.files.has(path) || this.index.hasPathIgnoringCase(path); }

  /** A new file at `path`, or "path 1", "path 2" … when it is taken. Returns the path used. */
  async create(path, text = '') {
    const free = uniquePath(normalize(path), (p) => this.taken(p));
    await this.write(free, text);
    return free;
  }

  async createFolder(path) {
    const free = uniquePath(normalize(path), (p) => this.taken(p));
    await this.ensureFolders(free);
    this.events.changed?.([free], 'create');
    return free;
  }

  // ───────────────────────── rename, move, delete

  /**
   * Renames a file or folder. Links to the moved notes are rewritten in every note (Settings ›
   * Files › Update links), and the moved notes' own relative links are kept pointing where they did.
   * Returns { path, changed: [notes whose links changed] }.
   */
  async rename(from, to) {
    to = normalize(to);
    if (from === to) return { path: to, changed: [] };
    const caseOnly = from.toLowerCase() === to.toLowerCase();
    if (!caseOnly && this.taken(to)) throw new Error(`exists:${to}`);
    const wasFolder = this.index.isFolder(from);
    const moving = new Set([...this.index.files.keys()].filter((key) => key === from || key.startsWith(`${from}/`)));
    const newPath = (p) => (moving.has(p) ? to + p.slice(from.length) : p);
    // Before the move, while every link still resolves as the user wrote it: each link to a moved
    // file (and each path-like link of a moved note) becomes a placeholder; after the move the
    // placeholders get the new link text. Placeholders are plain letters, safe inside URL links.
    const pending = new Map();
    const tokens = [];
    if (this.settings().autoUpdateLinks !== false) {
      for (const [source, meta] of this.index.meta) {
        const sourceMoves = moving.has(source);
        const targets = new Set();
        for (const link of meta.links) {
          const target = this.index.resolve(link.path, source);
          if (target && (moving.has(target) || (sourceMoves && /[/.]/.test(link.path)))) targets.add(target);
        }
        if (!targets.size) continue;
        let text = this.index.texts.get(source);
        for (const target of targets) {
          text = updateLinks(text, {
            oldPath: target,
            fromPath: source,
            resolve: (p) => this.index.resolve(p, source),
            linkText: (_from, markdown) => { tokens.push({ target, markdown }); return `MYMDSHARELINK${tokens.length - 1}Z`; },
          });
        }
        pending.set(source, text);
      }
    }
    this.markOwn(from);
    this.markOwn(to);
    await this.ensureFolders(dirname(to));
    await this.vault.rename(from, to);
    const moved = this.index.renamePath(from, to);
    if (wasFolder) this.index.files.set(to, { ...(this.index.files.get(to) ?? {}), path: to, dir: true });
    const changed = [];
    for (const [oldSource, text] of pending) {
      const source = newPath(oldSource);
      const next = text.replace(/MYMDSHARELINK(\d+)Z/g, (_, k) => {
        const { target, markdown } = tokens[Number(k)];
        const path = this.linkPathFor(newPath(target), source, markdown);
        return markdown ? encodeURI(path).replace(/\(/g, '%28').replace(/\)/g, '%29') : path;
      });
      if (next !== this.index.texts.get(source)) {
        await this.write(source, next);
        changed.push(source);
      }
    }
    this.renameBookmarks(moved);
    if (this.config.app.itemIcons && Object.keys(this.config.app.itemIcons).length) { this.config.app.itemIcons = moveItemIcons(this.config.app.itemIcons, moved); this.saveConfig('app'); }
    this.events.changed?.([from, to], 'rename');
    return { path: to, changed, moved };
  }

  async move(paths, folder) {
    const results = [];
    for (const path of paths) {
      if (folder === path || folder.startsWith(`${path}/`)) continue;
      const target = uniquePath(join(folder, basename(path)), (p) => this.taken(p));
      results.push(await this.rename(path, target));
    }
    return results;
  }

  async copy(from) {
    const target = uniquePath(join(dirname(from), `${stem(from)} 1${extname(from) ? `.${extname(from)}` : ''}`), (p) => this.taken(p));
    this.markOwn(target);
    await this.vault.copy(from, target);
    const entries = await this.vault.list();
    this.index.setEntries(entries);
    if (isNote(target)) this.index.setText(target, await this.vault.read(target));
    this.events.changed?.([target], 'create');
    return target;
  }

  async delete(path, mode = this.settings().deleteMode ?? 'vault') {
    this.markOwn(path);
    await this.vault.delete(path, mode);
    this.index.removePath(path);
    if (mode === 'vault') {
      // The vault's own trash is hidden: it does not show in the file list or the index.
      for (const key of [...this.index.files.keys()]) if (key === '.trash' || key.startsWith('.trash/')) this.index.files.delete(key);
    }
    this.events.changed?.([path], 'delete');
  }

  // ───────────────────────── new files: where and how they are named

  folderOf(path) { return path ? (this.index.isFolder(path) ? path : dirname(path)) : ''; }

  newNoteFolder(current = '') {
    const s = this.settings();
    if (s.newNoteLocation === 'current') return this.folderOf(current);
    if (s.newNoteLocation === 'folder') return normalize(s.newNoteFolder ?? '');
    return '';
  }

  /** Where a pasted or recorded attachment named `name` goes for the note `fromNote`. */
  attachmentPath(name, fromNote = '') {
    const s = this.settings();
    const here = dirname(fromNote);
    let folder = '';
    if (s.attachmentLocation === 'current') folder = here;
    else if (s.attachmentLocation === 'subfolder') folder = join(here, s.attachmentSubfolder || 'attachments');
    else if (s.attachmentLocation === 'folder') folder = normalize(s.attachmentFolder || 'attachments');
    return uniquePath(join(folder, cleanName(name) || 'file'), (p) => this.taken(p));
  }

  /** The text of a link from `fromPath` to `target` in the user's link style. embed: "![[…]]". */
  linkTo(target, fromPath = '', { embed = false, alias = '', sub = '' } = {}) {
    const s = this.settings();
    const note = isNote(target);
    if (s.useWikiLinks !== false) {
      let text = this.linkPathFor(target, fromPath, false);
      if (note) text = text.replace(/\.md$/, '');
      return `${embed ? '!' : ''}[[${text}${sub ? `#${sub}` : ''}${alias ? `|${alias}` : ''}]]`;
    }
    const path = this.linkPathFor(target, fromPath, true);
    const encoded = encodeURI(path).replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `${embed ? '!' : ''}[${alias || (note ? stem(target) : basename(target))}](${encoded}${sub ? `#${encodeURI(sub)}` : ''})`;
  }

  /** The path written in a link: shortest unambiguous, relative to the note, or from the vault root. */
  linkPathFor(target, fromPath, markdown = false) {
    const s = this.settings();
    const note = isNote(target);
    if (s.linkFormat === 'relative') return relativePath(fromPath, target).replace(note && !markdown ? /\.md$/ : /$^/, '');
    if (s.linkFormat === 'absolute') return note && !markdown ? target.replace(/\.md$/, '') : target;
    const short = this.index.linkText(target, fromPath);
    return note && markdown && !short.endsWith('.md') ? `${short}.md` : short;
  }

  // ───────────────────────── daily notes, unique notes, templates

  dailyPath(date = new Date()) {
    const s = this.settings();
    const name = formatDate(date, s.dailyFormat || 'YYYY-MM-DD', s.language);
    return `${join(normalize(s.dailyFolder ?? ''), name)}.md`;
  }

  /** Today's (or `date`'s) daily note: opened when it exists, made from the template when not. */
  async daily(date = new Date()) {
    const path = this.dailyPath(date);
    if (this.exists(path)) return path;
    const s = this.settings();
    const template = s.dailyTemplate ? await this.templateText(s.dailyTemplate) : '';
    const text = template ? applyTemplate(template, { title: stem(path), date, dateFormat: s.templateDateFormat, timeFormat: s.templateTimeFormat, language: s.language }) : '';
    await this.write(path, text);
    return path;
  }

  /** Daily notes that exist, oldest first. */
  dailyNotes() {
    const s = this.settings();
    const folder = normalize(s.dailyFolder ?? '');
    return this.index.notes.filter((p) => dirname(p) === folder).filter((p) => isDailyName(stem(p), s.dailyFormat || 'YYYY-MM-DD')).sort();
  }

  async uniqueNote() {
    const s = this.settings();
    const name = formatDate(new Date(), s.uniquePrefix || 'YYYYMMDDHHmm', s.language);
    const path = uniquePath(`${join(normalize(s.uniqueFolder ?? ''), name)}.md`, (p) => this.taken(p));
    const template = s.uniqueTemplate ? await this.templateText(s.uniqueTemplate) : '';
    await this.write(path, template ? applyTemplate(template, { title: stem(path), dateFormat: s.templateDateFormat, timeFormat: s.templateTimeFormat, language: s.language }) : '');
    return path;
  }

  templates() {
    const folder = normalize(this.settings().templatesFolder ?? '');
    if (!folder) return [];
    return this.index.notes.filter((p) => p.startsWith(`${folder}/`)).sort();
  }

  async templateText(pathOrName) {
    const resolved = this.exists(pathOrName) ? pathOrName : this.index.resolve(pathOrName) ?? this.index.resolve(join(this.settings().templatesFolder ?? '', pathOrName));
    return resolved ? this.read(resolved) : '';
  }

  // ───────────────────────── changes from outside (the file watcher, another program)

  /** Re-reads what changed on disk. Returns the paths that really changed (not this app's own writes). */
  async refresh(paths = null) {
    const entries = await this.vault.list();
    const before = new Map(this.index.files);
    this.index.setEntries(entries);
    const changed = [];
    for (const entry of entries) {
      if (entry.dir) continue;
      const old = before.get(entry.path);
      const touched = !old || old.mtime !== entry.mtime || old.size !== entry.size || paths?.includes(entry.path);
      if (!touched || this.isOwn(entry.path)) continue;
      if (isNote(entry.path)) {
        try {
          const text = await this.vault.read(entry.path);
          if (text === this.index.texts.get(entry.path)) continue;
          this.index.setText(entry.path, text);
        } catch { continue; }
      }
      changed.push(entry.path);
    }
    for (const path of before.keys()) if (!this.index.files.has(path)) changed.push(path);
    this.index.version++;
    return changed;
  }

  // ───────────────────────── bookmarks

  /** Every bookmark, also those inside groups ({ type: 'group', title, items }). */
  allBookmarks(list = this.config.bookmarks, out = []) {
    for (const b of list) { if (b.type === 'group') this.allBookmarks(b.items ?? [], out); else out.push(b); }
    return out;
  }

  isBookmarked(path) { return this.allBookmarks().some((b) => b.type === 'file' && b.path === path); }

  toggleBookmark(item) {
    const same = (b) => b.type === item.type && b.path === item.path && (b.query ?? '') === (item.query ?? '') && (b.sub ?? '') === (item.sub ?? '');
    // Already there (also in a group): taken away.
    const remove = (list) => {
      const at = list.findIndex(same);
      if (at >= 0) { list.splice(at, 1); return true; }
      return list.some((b) => b.type === 'group' && remove(b.items ?? []));
    };
    const removed = remove(this.config.bookmarks);
    if (!removed) this.config.bookmarks.push({ ...item, ctime: Date.now() });
    this.saveConfig('bookmarks');
    return !removed;
  }

  /** A bookmark group with the given bookmarks in it (Bookmark all tabs, New bookmark group). */
  addBookmarkGroup(title, items = []) {
    this.config.bookmarks.push({ type: 'group', title, items: items.map((b) => ({ ...b, ctime: Date.now() })), ctime: Date.now() });
    this.saveConfig('bookmarks');
  }

  /** The bookmark at a key ("3" or "3.1" inside a group): { item, list, index } or null. */
  bookmarkAt(key) {
    let list = this.config.bookmarks;
    const parts = String(key).split('.').map(Number);
    for (let k = 0; k < parts.length; k++) {
      const item = list[parts[k]];
      if (!item) return null;
      if (k === parts.length - 1) return { item, list, index: parts[k] };
      if (item.type !== 'group') return null;
      list = item.items ?? (item.items = []);
    }
    return null;
  }

  /** Bookmarks follow renamed files. */
  renameBookmarks(moved) {
    const map = new Map(moved);
    let any = false;
    for (const b of this.allBookmarks()) if (b.path && map.has(b.path)) { b.path = map.get(b.path); any = true; }
    if (any) this.saveConfig('bookmarks');
  }
}

/** Does `name` look like a daily note name in `format` (digits where the format has digits)? */
export function isDailyName(name, format) {
  const re = format.replace(/\[([^\]]*)\]/g, (_, lit) => lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .replace(/YYYY|GGGG/g, '\\d{4}').replace(/YY|MM|DD|HH|mm|ss|WW|ww/g, '\\d{2}').replace(/\b[MDHmswW]\b/g, '\\d{1,2}')
    .replace(/dddd|ddd|MMMM|MMM/g, '\\S+');
  try { return new RegExp(`^${re}$`).test(name); } catch { return false; }
}

export const isConfigPath = (path) => path === CONFIG_DIR || path.startsWith(`${CONFIG_DIR}/`);
export { isCanvas, isNote };
