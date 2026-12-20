// Catalogs: the tree assets are sorted into. A library keeps a plain list of them:
//   [{ id, path }]   the id is what assets name, so that a catalog can be renamed, moved, deleted and brought back without touching an asset;
//                    the path says where it hangs: 'Furniture/Chairs'
// The file's are in doc.assetCatalogs, those of the user's own library beside it. An asset from an older file names its catalog in plain words; that
// counts as a path until the catalogs of its library are edited.

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCatalogId = (v) => ID.test(v ?? '');
export function newCatalogId() {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

/** A name that can be one step of a path. */
export const cleanName = (name) => String(name ?? '').trim().replace(/[/\\:]/g, '-');
export const cleanPath = (path) => String(path ?? '').split('/').map(cleanName).filter(Boolean).join('/');
export const leafOf = (path) => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
/** Whether a path is that of a catalog, or of one inside it. */
export const isInside = (path, root) => path === root || path.startsWith(`${root}/`);

export const catalogById = (list, id) => list.find((c) => c.id === id) ?? null;
export const catalogByPath = (list, path) => list.find((c) => c.path === path) ?? null;
/** Where the catalog an asset names is, '' for none: the asset is unassigned. */
export const pathOfCatalog = (list, value) => (value ? catalogById(list, value)?.path ?? (isCatalogId(value) ? '' : cleanPath(value)) : '');

const sort = (list) => list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
function freePath(list, path, but = null) {
  const taken = new Set(list.filter((c) => c !== but).map((c) => c.path));
  if (!taken.has(path)) return path;
  const stem = path.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const next = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(next)) return next; }
}
/** The catalog at a path, made with everything above it when it is not there. */
export function ensureCatalog(list, path) {
  const clean = cleanPath(path);
  if (!clean) return null;
  const there = catalogByPath(list, clean);
  if (there) return there;
  if (parentOf(clean)) ensureCatalog(list, parentOf(clean));
  const made = { id: newCatalogId(), path: clean };
  list.push(made);
  sort(list);
  return made;
}
export function addCatalog(list, parent = '', name = 'Catalog') {
  const above = cleanPath(parent);
  return ensureCatalog(list, freePath(list, `${above ? `${above}/` : ''}${cleanName(name) || 'Catalog'}`));
}
/** Takes a catalog away with all inside it. Returns how many went. */
export function removeCatalog(list, id) {
  const root = catalogById(list, id);
  if (!root) return 0;
  const left = list.filter((c) => !isInside(c.path, root.path));
  const n = list.length - left.length;
  list.splice(0, list.length, ...left);
  return n;
}
function place(list, catalog, path) {
  const from = catalog.path;
  if (path === from) return false;
  const to = freePath(list, path, catalog);
  for (const c of list) if (isInside(c.path, from)) c.path = to + c.path.slice(from.length);
  sort(list);
  return true;
}
/** Gives a catalog another name; what is inside goes along. False when that is its name already, or is none. */
export function renameCatalog(list, id, name) {
  const c = catalogById(list, id);
  const clean = cleanName(name);
  return Boolean(c && clean) && place(list, c, `${parentOf(c.path) ? `${parentOf(c.path)}/` : ''}${clean}`);
}
/** Hangs a catalog into another, or on the top without one. A catalog cannot go into itself. */
export function moveCatalog(list, id, into = null) {
  const c = catalogById(list, id);
  const parent = into ? catalogById(list, into) : null;
  if (!c || (into && !parent) || (parent && isInside(parent.path, c.path))) return false;
  return place(list, c, `${parent ? `${parent.path}/` : ''}${leafOf(c.path)}`);
}

/** Paths as a tree, by name: [{ name, path, children }]. What a path goes through is there even when nobody named it. */
export function catalogTree(paths) {
  const top = { path: '', children: [] };
  const nodes = new Map([['', top]]);
  const node = (path) => {
    if (nodes.has(path)) return nodes.get(path);
    const made = { name: leafOf(path), path, children: [] };
    nodes.set(path, made);
    node(parentOf(path)).children.push(made);
    return made;
  };
  for (const path of paths) if (path) node(path);
  for (const n of nodes.values()) n.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return top.children;
}

// ─────────────── undoing edits of catalogs: steps of their own, beside those of the document

const copy = (list) => list.map((c) => ({ ...c }));
/** The edits of one list that can be undone. Another list (another file was opened) starts anew. */
export function catalogSteps(ctx, source, list) {
  const all = (ctx.catalogSteps ??= {});
  if (all[source]?.list !== list) all[source] = { list, undo: [], redo: [] };
  return all[source];
}
/** Keeps the list as it is now, before an edit. */
export function pushCatalogs(ctx, source, list) {
  const steps = catalogSteps(ctx, source, list);
  steps.undo.push(copy(list));
  if (steps.undo.length > 64) steps.undo.shift();
  steps.redo = [];
}
export function stepCatalogs(ctx, source, list, redo = false) {
  const steps = catalogSteps(ctx, source, list);
  const [from, to] = redo ? [steps.redo, steps.undo] : [steps.undo, steps.redo];
  if (!from.length) return false;
  to.push(copy(list));
  list.splice(0, list.length, ...from.pop());
  return true;
}
