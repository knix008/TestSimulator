// The .mapd file (and .mapdt template): one JSON document with the pages, pictures (data URLs),
// styles, variables, comments, saved versions and enabled libraries. Reading checks and completes
// what an older or hand-made file lacks; writing drops pictures nothing uses any more.
import { clone, createDocument, createNode, createPage, FORMAT, FORMAT_VERSION, newId, TYPES, walk } from './model.js';

export const EXTENSION = 'mapd';
export const TEMPLATE_EXTENSION = 'mapdt';

/** The document as file text. */
export function serialize(doc, { template = false, pretty = false } = {}) {
  const out = clone(doc);
  out.format = FORMAT;
  out.version = FORMAT_VERSION;
  out.images = usedImages(doc);
  out.meta = { ...(out.meta ?? {}), modified: new Date().toISOString(), ...(template ? { template: true } : {}) };
  if (template) { out.versions = []; out.comments = []; }
  return JSON.stringify(out, null, pretty ? 1 : 0);
}

/** Only the pictures some layer (or a saved version, or a library) still uses. */
export function usedImages(doc) {
  const ids = new Set();
  const scan = (value) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const v of value) scan(v); return; }
    if (value.type === 'image' && value.imageId) ids.add(value.imageId);
    for (const [k, v] of Object.entries(value)) if (k !== 'images') scan(v);
  };
  scan(doc.pages); scan(doc.styles); scan(doc.libraries); scan(doc.versions);
  return Object.fromEntries(Object.entries(doc.images ?? {}).filter(([id]) => ids.has(id)));
}

/** Reads file text into a document (throws with a readable message when it is not one). */
export function parse(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('The file is not a design document (not JSON).'); }
  if (!data || typeof data !== 'object' || data.format !== FORMAT) throw new Error('The file is not a design document.');
  if ((data.version ?? 1) > FORMAT_VERSION) throw new Error('The file was made by a newer version of the program.');
  return normalize(data);
}

/** Completes a document: missing lists, ids, defaults on layers, unknown layer kinds dropped. */
export function normalize(data) {
  const base = createDocument(data.name ?? 'Untitled');
  const doc = { ...base, ...data };
  doc.pages = Array.isArray(data.pages) && data.pages.length ? data.pages.map(normalizePage) : [createPage('Page 1')];
  doc.images = data.images && typeof data.images === 'object' ? data.images : {};
  doc.styles = data.styles && typeof data.styles === 'object' ? data.styles : {};
  doc.variables = { collections: data.variables?.collections ?? [], vars: data.variables?.vars ?? {} };
  doc.comments = Array.isArray(data.comments) ? data.comments : [];
  doc.versions = Array.isArray(data.versions) ? data.versions : [];
  doc.libraries = Array.isArray(data.libraries) ? data.libraries : [];
  doc.meta = data.meta ?? {};
  doc.id = data.id ?? newId('d');
  return doc;
}

function normalizePage(page) {
  const p = { ...createPage(page.name ?? 'Page'), ...page };
  p.id = page.id ?? newId('p');
  p.children = (page.children ?? []).map(normalizeNode).filter(Boolean);
  p.flows = page.flows ?? [];
  p.guides = page.guides ?? [];
  return p;
}

function normalizeNode(node) {
  if (!node || !TYPES.includes(node.type)) return null;
  const fresh = createNode(node.type);
  const out = { ...fresh, ...node };
  out.id = node.id ?? newId();
  if (Array.isArray(node.children)) out.children = node.children.map(normalizeNode).filter(Boolean);
  else if (fresh.children) out.children = [];
  for (const key of ['x', 'y', 'width', 'height', 'rotation', 'opacity']) if (!Number.isFinite(out[key])) out[key] = fresh[key];
  return out;
}

/** A document's state without pictures (undo snapshots, version history). */
export function snapshot(doc) {
  const { images, versions, ...rest } = doc;
  return JSON.stringify(rest);
}

/** Puts a snapshot back (keeping pictures and saved versions). */
export function restoreSnapshot(doc, text) {
  const data = JSON.parse(text);
  for (const key of Object.keys(doc)) if (key !== 'images' && key !== 'versions') delete doc[key];
  Object.assign(doc, data);
  return doc;
}

// ───────────────────────── version history

/** Saves a named version of the document (File → Save to version history). */
export function saveVersion(doc, name = '', description = '', author = '') {
  const v = { id: newId('v'), name, description, author, created: new Date().toISOString(), state: snapshot(doc) };
  doc.versions = [v, ...(doc.versions ?? [])].slice(0, 200);
  return v;
}

/** The document as it was at a version (a new object; the current one is not changed). */
export function versionDocument(doc, versionId) {
  const v = (doc.versions ?? []).find((x) => x.id === versionId);
  if (!v) return null;
  return { ...JSON.parse(v.state), images: doc.images, versions: doc.versions };
}

/** Restores a version: the current state is saved as a version first, so nothing is lost. */
export function restoreVersion(doc, versionId) {
  const v = (doc.versions ?? []).find((x) => x.id === versionId);
  if (!v) return false;
  saveVersion(doc, '', 'Before restoring', '');
  restoreSnapshot(doc, v.state);
  return true;
}

// ───────────────────────── comments

/**
 * A comment thread pinned to the canvas: page coordinates, or relative to a layer (it moves with it).
 * { id, pageId, nodeId, x, y, author, text, created, resolved, replies: [{ id, author, text, created }], reactions }
 */
export function addComment(doc, { pageId, nodeId = null, x, y, author = '', text }) {
  const c = { id: newId('c'), pageId, nodeId, x, y, author, text: String(text ?? ''), created: new Date().toISOString(), resolved: false, replies: [], reactions: {} };
  doc.comments = [...(doc.comments ?? []), c];
  return c;
}

export function replyComment(doc, id, author, text) {
  const c = (doc.comments ?? []).find((x) => x.id === id);
  if (!c) return null;
  const r = { id: newId('r'), author, text: String(text ?? ''), created: new Date().toISOString() };
  c.replies.push(r);
  return r;
}

export function resolveComment(doc, id, resolved = true) {
  const c = (doc.comments ?? []).find((x) => x.id === id);
  if (c) c.resolved = resolved;
  return c;
}

export function deleteComment(doc, id, replyId = null) {
  if (replyId) { const c = doc.comments.find((x) => x.id === id); if (c) c.replies = c.replies.filter((r) => r.id !== replyId); return; }
  doc.comments = (doc.comments ?? []).filter((x) => x.id !== id);
}

export function reactComment(doc, id, emoji, author) {
  const c = (doc.comments ?? []).find((x) => x.id === id);
  if (!c) return;
  c.reactions = c.reactions ?? {};
  const list = new Set(c.reactions[emoji] ?? []);
  if (list.has(author)) list.delete(author); else list.add(author);
  if (list.size) c.reactions[emoji] = [...list]; else delete c.reactions[emoji];
}

/** Searches comments: text, author; filters resolved / page. */
export function findComments(doc, { query = '', pageId = null, showResolved = false } = {}) {
  const q = query.trim().toLowerCase();
  return (doc.comments ?? []).filter((c) => (showResolved || !c.resolved) && (!pageId || c.pageId === pageId)
    && (!q || [c.text, c.author, ...c.replies.map((r) => r.text)].some((s) => String(s).toLowerCase().includes(q))));
}

// ───────────────────────── find and replace

/** Layers whose name or text contains the query: [{ page, node }]. */
export function findLayers(doc, query, { inText = true, inNames = true, caseSensitive = false, pageId = null } = {}) {
  const q = caseSensitive ? query : query.toLowerCase();
  const out = [];
  if (!q) return out;
  for (const page of doc.pages) {
    if (pageId && page.id !== pageId) continue;
    walk(page, (n) => {
      const norm = (s) => (caseSensitive ? String(s ?? '') : String(s ?? '').toLowerCase());
      if ((inNames && norm(n.name).includes(q)) || (inText && n.type === 'TEXT' && norm(n.characters).includes(q))) out.push({ page, node: n });
    });
  }
  return out;
}

/** Replaces text in text layers. Returns how many layers changed. */
export function replaceText(doc, query, replacement, { caseSensitive = false, pageId = null } = {}) {
  if (!query) return 0;
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  let count = 0;
  for (const page of doc.pages) {
    if (pageId && page.id !== pageId) continue;
    walk(page, (n) => {
      if (n.type !== 'TEXT' || !re.test(n.characters ?? '')) return;
      re.lastIndex = 0;
      n.characters = n.characters.replace(re, () => replacement);
      n.spans = [];
      count += 1;
    });
  }
  return count;
}
