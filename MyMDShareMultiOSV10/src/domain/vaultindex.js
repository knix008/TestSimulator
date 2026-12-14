// The vault's metadata cache: every file, and for every note what parseNote found. Answers the
// questions the panes ask: where does a link go, what links here (backlinks), unlinked mentions,
// tags with counts, all properties, unresolved links, the graph.
import { parseNote, tagParents } from './metadata.js';
import { basename, dirname, extname, isNote, join, normalize, stem } from './paths.js';
import { splitFrontmatter } from './frontmatter.js';

export class VaultIndex {
  constructor() {
    /** path → { path, dir, size, mtime, ctime } */
    this.files = new Map();
    /** note path → parseNote result */
    this.meta = new Map();
    /** note path → text (kept for search, mentions, previews) */
    this.texts = new Map();
    this.byName = new Map();
    this.version = 0;
  }

  // ───────── files

  setEntries(entries) {
    this.files = new Map(entries.map((e) => [e.path, e]));
    for (const path of [...this.meta.keys()]) if (!this.files.has(path)) { this.meta.delete(path); this.texts.delete(path); }
    this.rebuildNames();
  }

  addEntry(entry) {
    this.files.set(entry.path, entry);
    this.rebuildNames();
  }

  removePath(path) {
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) {
        this.files.delete(key);
        this.meta.delete(key);
        this.texts.delete(key);
      }
    }
    this.rebuildNames();
    this.version++;
  }

  renamePath(from, to) {
    const moved = [];
    for (const [key, entry] of [...this.files]) {
      if (key === from || key.startsWith(`${from}/`)) {
        const next = to + key.slice(from.length);
        this.files.delete(key);
        this.files.set(next, { ...entry, path: next });
        if (this.meta.has(key)) { this.meta.set(next, this.meta.get(key)); this.meta.delete(key); }
        if (this.texts.has(key)) { this.texts.set(next, this.texts.get(key)); this.texts.delete(key); }
        moved.push([key, next]);
      }
    }
    this.rebuildNames();
    this.version++;
    return moved;
  }

  rebuildNames() {
    this.byName = new Map();
    for (const entry of this.files.values()) {
      if (entry.dir) continue;
      const keys = [basename(entry.path).toLowerCase()];
      if (isNote(entry.path)) keys.push(stem(entry.path).toLowerCase());
      for (const key of keys) {
        const list = this.byName.get(key) ?? [];
        list.push(entry.path);
        this.byName.set(key, list);
      }
    }
    for (const [path, meta] of this.meta) {
      for (const alias of meta.aliases ?? []) {
        const key = `alias:${alias.toLowerCase()}`;
        const list = this.byName.get(key) ?? [];
        list.push(path);
        this.byName.set(key, list);
      }
    }
  }

  setText(path, text) {
    const before = this.meta.get(path);
    this.texts.set(path, text);
    const meta = parseNote(text);
    this.meta.set(path, meta);
    if (!this.files.has(path)) this.files.set(path, { path, dir: false, size: text.length, mtime: Date.now(), ctime: Date.now() });
    if (JSON.stringify(before?.aliases ?? []) !== JSON.stringify(meta.aliases)) this.rebuildNames();
    this.version++;
    return meta;
  }

  get notes() { return [...this.files.values()].filter((e) => !e.dir && isNote(e.path)).map((e) => e.path); }
  get folders() { return [...this.files.values()].filter((e) => e.dir).map((e) => e.path); }
  get allFiles() { return [...this.files.values()].filter((e) => !e.dir).map((e) => e.path); }
  exists(path) { return this.files.has(path); }
  isFolder(path) { return Boolean(this.files.get(path)?.dir); }
  hasPathIgnoringCase(path) { const low = path.toLowerCase(); return [...this.files.keys()].some((k) => k.toLowerCase() === low); }

  // ───────── links

  /**
   * Where a link from `from` goes: an exact vault path, the path with ".md", a path relative to the
   * linking note, or else the file with that name (the closest to the linking note when there are several).
   */
  resolve(linkPath, from = '') {
    const target = normalize(String(linkPath ?? '').trim());
    if (!target) return from || null;
    const candidates = [target, `${target}.md`];
    const relative = join(dirname(from), target);
    candidates.push(relative, `${relative}.md`);
    for (const c of candidates) {
      const entry = this.files.get(c);
      if (entry && !entry.dir) return c;
    }
    const lower = target.toLowerCase();
    for (const c of [lower, `${lower}.md`]) {
      for (const key of this.files.keys()) if (key.toLowerCase() === c && !this.files.get(key).dir) return key;
    }
    const name = basename(target).toLowerCase();
    let list = this.byName.get(name) ?? this.byName.get(name.replace(/\.md$/, '')) ?? [];
    if (target.includes('/')) list = list.filter((p) => p.toLowerCase().endsWith(`${lower}.md`) || p.toLowerCase().endsWith(lower));
    if (!list.length) list = this.byName.get(`alias:${lower}`) ?? [];
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const fromDir = dirname(from);
    return [...list].sort((a, b) => closeness(b, fromDir) - closeness(a, fromDir) || a.length - b.length || a.localeCompare(b))[0];
  }

  /** The shortest text that links to `path` from `from` without being ambiguous ("Note", or "Folder/Note"). */
  linkText(path, from = '') {
    const name = isNote(path) ? stem(path) : basename(path);
    if (this.resolve(name, from) === path) return name;
    return isNote(path) ? path.replace(/\.md$/, '') : path;
  }

  /** Every link of a note with where it goes. */
  outgoing(path) {
    const meta = this.meta.get(path);
    if (!meta) return [];
    return meta.links.map((link) => ({ ...link, resolved: this.resolve(link.path, path) }));
  }

  /** Notes that link to `path`: [{ source, links }]. */
  backlinks(path) {
    const out = [];
    for (const [source, meta] of this.meta) {
      const hits = meta.links.filter((link) => this.resolve(link.path, source) === path && !(source === path && !link.path));
      if (hits.length) out.push({ source, links: hits });
    }
    return out.sort((a, b) => a.source.localeCompare(b.source));
  }

  /** Places where a note's name or aliases appear as plain text but are not linked. */
  unlinkedMentions(path) {
    const names = [stem(path), ...(this.meta.get(path)?.aliases ?? [])].filter((n) => n && n.length >= 2);
    if (!names.length) return [];
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])(${names.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
    const out = [];
    for (const [source, text] of this.texts) {
      if (source === path) continue;
      const { body, bodyStart } = splitFrontmatter(text);
      const lines = body.split('\n');
      const hits = [];
      let fence = false;
      lines.forEach((line, k) => {
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        if (fence) return;
        const masked = line.replace(/!?\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)|`[^`]*`/g, (s) => ' '.repeat(s.length));
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(masked))) hits.push({ line: bodyStart + k, col: m.index + m[1].length, length: m[2].length, text: line, match: m[2] });
      });
      if (hits.length) out.push({ source, hits });
    }
    return out.sort((a, b) => a.source.localeCompare(b.source));
  }

  /** Links that go nowhere: [{ target, sources: [path] }]. */
  unresolved() {
    const map = new Map();
    for (const [source, meta] of this.meta) {
      for (const link of meta.links) {
        if (!link.path || this.resolve(link.path, source)) continue;
        const key = link.path;
        const entry = map.get(key) ?? { target: key, sources: new Set() };
        entry.sources.add(source);
        map.set(key, entry);
      }
    }
    return [...map.values()].map((e) => ({ target: e.target, sources: [...e.sources] })).sort((a, b) => a.target.localeCompare(b.target));
  }

  // ───────── tags and properties

  /** tag → count of notes (nested tags count for every parent). */
  tagCounts() {
    const counts = new Map();
    for (const meta of this.meta.values()) {
      const seen = new Set();
      for (const { tag } of meta.tags) for (const parent of tagParents(tag)) seen.add(parent);
      for (const tag of seen) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return counts;
  }

  /** Notes having `tag` (or a nested tag below it); case-insensitive. */
  notesWithTag(tag) {
    const want = tag.replace(/^#/, '').toLowerCase();
    return [...this.meta].filter(([, meta]) => meta.tags.some((t) => { const low = t.tag.toLowerCase(); return low === want || low.startsWith(`${want}/`); })).map(([p]) => p).sort();
  }

  /** property name → { count, type sample } */
  properties() {
    const out = new Map();
    for (const meta of this.meta.values()) {
      for (const [key, value] of Object.entries(meta.frontmatter ?? {})) {
        const entry = out.get(key) ?? { key, count: 0, values: new Map() };
        entry.count++;
        for (const v of Array.isArray(value) ? value : [value]) if (v != null && typeof v !== 'object') entry.values.set(String(v), (entry.values.get(String(v)) ?? 0) + 1);
        out.set(key, entry);
      }
    }
    return out;
  }

  // ───────── graph

  /**
   * Nodes and links for the graph view. options: tags (tags as nodes), attachments, unresolved
   * (links to missing notes as nodes), orphans, filter(path) → bool, local: { path, depth }.
   */
  graph({ tags = false, attachments = false, unresolved = false, orphans = true, filter = null, local = null } = {}) {
    const nodes = new Map();
    const links = [];
    const add = (id, kind, label) => { if (!nodes.has(id)) nodes.set(id, { id, kind, label, degree: 0 }); return nodes.get(id); };
    for (const path of this.allFiles) {
      const note = isNote(path);
      if (!note && !attachments && extname(path) !== 'canvas') continue;
      if (filter && !filter(path)) continue;
      add(path, note ? 'note' : extname(path) === 'canvas' ? 'canvas' : 'attachment', note ? stem(path) : basename(path));
    }
    for (const [source, meta] of this.meta) {
      if (!nodes.has(source)) continue;
      const seen = new Set();
      for (const link of meta.links) {
        let target = this.resolve(link.path, source);
        if (!target) {
          if (!unresolved || !link.path) continue;
          target = `unresolved:${link.path}`;
          add(target, 'unresolved', link.path);
        }
        if (!nodes.has(target) || target === source || seen.has(target)) continue;
        seen.add(target);
        links.push({ source, target });
      }
      if (tags) {
        for (const { tag } of meta.tags) {
          const id = `tag:${tag.toLowerCase()}`;
          add(id, 'tag', `#${tag}`);
          if (!seen.has(id)) { seen.add(id); links.push({ source, target: id }); }
        }
      }
    }
    for (const link of links) { nodes.get(link.source).degree++; nodes.get(link.target).degree++; }
    let list = [...nodes.values()];
    let linkList = links;
    if (local?.path) {
      const keep = new Set([local.path]);
      let frontier = [local.path];
      for (let d = 0; d < (local.depth ?? 1); d++) {
        const next = [];
        for (const link of links) {
          for (const [a, b] of [[link.source, link.target], [link.target, link.source]]) {
            if (frontier.includes(a) && !keep.has(b)) { keep.add(b); next.push(b); }
          }
        }
        frontier = next;
      }
      list = list.filter((n) => keep.has(n.id));
      linkList = links.filter((l) => keep.has(l.source) && keep.has(l.target));
    } else if (!orphans) {
      list = list.filter((n) => n.degree > 0);
    }
    return { nodes: list, links: linkList };
  }

  /** Notes without any link in or out. */
  orphans() {
    const linked = new Set();
    for (const [source, meta] of this.meta) {
      for (const link of meta.links) {
        const target = this.resolve(link.path, source);
        if (target && target !== source) { linked.add(target); linked.add(source); }
      }
    }
    return this.notes.filter((p) => !linked.has(p));
  }
}

const closeness = (path, dir) => {
  const a = dirname(path).split('/');
  const b = dir.split('/');
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return k - Math.abs(a.length - b.length) * 0.01;
};

export const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The text of a note with every link to `oldPath` changed to `newPath`. `resolve(linkPath)` tells
 * where a link of this note goes now (before the rename); `linkText(newPath)` the new link text.
 */
export function updateLinks(text, { oldPath, resolve, linkText, fromPath }) {
  const changeWiki = (whole, bang, inner) => {
    const bar = inner.indexOf('|');
    const target = bar >= 0 ? inner.slice(0, bar) : inner;
    const alias = bar >= 0 ? inner.slice(bar) : '';
    const hash = target.indexOf('#');
    const path = hash >= 0 ? target.slice(0, hash) : target;
    const sub = hash >= 0 ? target.slice(hash) : '';
    if (!path.trim() || resolve(path.trim()) !== oldPath) return whole;
    const next = linkText(fromPath);
    return `${bang}[[${next}${sub}${alias}]]`;
  };
  const changeMd = (whole, bang, label, href, rest) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return whole;
    let decoded = href;
    try { decoded = decodeURI(href); } catch { /* keep */ }
    const hash = decoded.indexOf('#');
    const path = hash >= 0 ? decoded.slice(0, hash) : decoded;
    const sub = hash >= 0 ? decoded.slice(hash) : '';
    if (!path || resolve(path) !== oldPath) return whole;
    const next = linkText(fromPath, true);
    return `${bang}[${label}](${encodeURI(next)}${sub.replace(/ /g, '%20')}${rest})`;
  };
  return String(text)
    .replace(/(!?)\[\[([^\]\n]+?)\]\]/g, changeWiki)
    .replace(/(!?)\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?((?:\s+"[^"]*")?\s*)\)/g, changeMd);
}
