// Operators on what is linked from other files: making it local, overriding it, reading it again and taking the library away.
// Reading a file is the program's part: `ctx.libraryFiles` ({ link, reload, relocate }) does it where there is one; without it a library is
// read again from what was kept of its file when it came.
import { getObject } from './doc.js';
import { bool, choice, given } from './opprops.js';
import { rowsFor } from './outlinerops.js';
import { clearOverride, documentFrom, libraryOf, linkedBlocks, makeLocal, makeOverride, removeLibrary, resetOverride, sourceOf, syncLibrary } from './libraries.js';

const count = (n) => (n ? undefined : 'CANCELLED');
const once = (list) => [...new Set(list)];
const selectedObjects = (ctx) => ctx.doc.selected.map((id) => getObject(ctx.doc, id)).filter(Boolean);
const findLibrary = (doc, name) => (doc.libraries ?? []).find((l) => l.name === name || l.id === name) ?? null;
/** The materials an object uses, and the images and textures those use. */
function usedBy(doc, obj) {
  const mats = (obj.materials ?? []).map((id) => doc.materials.find((m) => m.id === id)).filter(Boolean);
  const images = new Set(mats.flatMap((m) => (m.nodes?.nodes ?? []).map((n) => n.values?.image)).filter(Boolean));
  const textures = new Set((obj.modifiers ?? []).map((m) => m.texture).filter(Boolean));
  for (const x of doc.textures ?? []) if (textures.has(x.id) && x.image) images.add(x.image);
  return [...mats, ...(doc.images ?? []).filter((x) => images.has(x.id)), ...(doc.textures ?? []).filter((x) => textures.has(x.id))];
}
/** Reads a library again from what was kept of its file. */
function syncFromKept(doc, lib) {
  const bytes = sourceOf(lib);
  if (!bytes) return false;
  syncLibrary(doc, lib, documentFrom(lib.kind, bytes));
  return true;
}

/** The blocks Outliner rows stand for: objects, linked collections (all their objects), data blocks and whole libraries. */
function blocksOfRows(ctx, keys) {
  const { doc } = ctx;
  const out = [];
  for (const r of rowsFor(ctx, keys)) {
    if (r.kind === 'library') { const lib = findLibrary(doc, r.id); if (lib) out.push(...linkedBlocks(doc, lib).map((x) => x[1])); continue; }
    if (r.kind === 'collection' && (r.item?.lib || r.item?.libName)) { const lib = (doc.libraries ?? []).find((l) => l.collection === r.id); if (lib) out.push(...linkedBlocks(doc, lib).filter(([field]) => field === 'objects').map((x) => x[1])); continue; }
    if (r.kind === 'object') { out.push(r.item); continue; }
    if (r.item && ['MATERIAL', 'IMAGE', 'TEXTURE', 'OBJECT'].includes(r.idKind)) out.push(r.item);
  }
  return once(out);
}

export function registerLibraryOps(register) {
  register({
    id: 'object.make_local', en: 'Make Local', ko: '로컬로 만들기', icon: 'link',
    poll: (ctx) => ctx.doc.mode === 'OBJECT' && linkedBlocks(ctx.doc).length > 0,
    props: [choice('type', 'Type', '종류', 'SELECT_OBJECT', ['SELECT_OBJECT', 'SELECT_OBDATA', 'SELECT_OBDATA_MATERIAL', 'ALL'])],
    exec: (ctx, p) => {
      const { doc } = ctx;
      if (p.type === 'ALL') return count(linkedBlocks(doc).filter(([, x]) => makeLocal(x)).length);
      const list = selectedObjects(ctx);
      const blocks = p.type === 'SELECT_OBDATA_MATERIAL' ? [...list, ...list.flatMap((o) => usedBy(doc, o))] : list;
      return count(once(blocks).filter(makeLocal).length);
    },
  });
  register({
    id: 'object.make_override_library', en: 'Make Library Override', ko: '라이브러리 재정의 만들기', icon: 'link',
    poll: (ctx) => ctx.doc.mode === 'OBJECT' && selectedObjects(ctx).some((o) => o.lib),
    props: [bool('hierarchy', 'Whole Hierarchy', '계층 전체', true)],
    // With the hierarchy, the children of what is overridden are too: a rig and what it moves change together.
    exec: (ctx, p) => {
      const { doc } = ctx;
      const chosen = new Set(selectedObjects(ctx).filter((o) => o.lib));
      if (p.hierarchy) for (let grew = true; grew;) { grew = false; for (const o of doc.objects) if (o.lib && !chosen.has(o) && [...chosen].some((c) => c.id === o.parent)) { chosen.add(o); grew = true; } }
      return count([...chosen].filter(makeOverride).length);
    },
  });

  const keys = given('keys', null, 'any');
  register({
    id: 'outliner.liboverride_operation', en: 'Library Override', ko: '라이브러리 재정의', icon: 'link',
    props: [choice('type', 'Operation', '작업', 'OVERRIDE_LIBRARY_CREATE_HIERARCHY', ['OVERRIDE_LIBRARY_CREATE_HIERARCHY', 'OVERRIDE_LIBRARY_RESET', 'OVERRIDE_LIBRARY_CLEAR_SINGLE', 'OVERRIDE_LIBRARY_MAKE_LOCAL']),
      choice('selection_set', 'Selection Set', '대상', 'SELECTED', ['SELECTED', 'CONTENT', 'SELECTED_AND_CONTENT']), keys],
    exec: (ctx, p) => {
      const { doc } = ctx;
      let list = blocksOfRows(ctx, p.keys);
      // What is inside: the children of the objects picked.
      if (p.selection_set !== 'SELECTED') {
        const inside = doc.objects.filter((o) => list.some((x) => x.id === o.parent));
        list = once(p.selection_set === 'CONTENT' ? inside : [...list, ...inside]);
      }
      if (p.type === 'OVERRIDE_LIBRARY_CREATE_HIERARCHY') return count(list.filter(makeOverride).length);
      if (p.type === 'OVERRIDE_LIBRARY_MAKE_LOCAL') return count(list.filter(makeLocal).length);
      const touched = list.filter(p.type === 'OVERRIDE_LIBRARY_RESET' ? resetOverride : clearOverride);
      for (const lib of once(touched.map((x) => libraryOf(doc, x)).filter(Boolean))) syncFromKept(doc, lib);
      return count(touched.length);
    },
  });
  register({
    id: 'outliner.liboverride_troubleshoot_operation', en: 'Troubleshoot Library Override', ko: '라이브러리 재정의 정리', icon: 'link',
    props: [choice('type', 'Operation', '작업', 'OVERRIDE_LIBRARY_RESYNC_HIERARCHY', ['OVERRIDE_LIBRARY_RESYNC_HIERARCHY', 'OVERRIDE_LIBRARY_DELETE_HIERARCHY']), keys],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const list = blocksOfRows(ctx, p.keys).filter((x) => x.override);
      const libs = once(list.map((x) => libraryOf(doc, x)).filter(Boolean));
      if (p.type === 'OVERRIDE_LIBRARY_DELETE_HIERARCHY') list.forEach(clearOverride);
      return count(libs.filter((lib) => syncFromKept(doc, lib)).length || (p.type === 'OVERRIDE_LIBRARY_DELETE_HIERARCHY' ? list.length : 0));
    },
  });

  // ── libraries
  const libraryOfRow = (ctx, p) => {
    if (p.library) return findLibrary(ctx.doc, p.library);
    const row = rowsFor(ctx, p.keys).find((r) => r.kind === 'library');
    return row ? findLibrary(ctx.doc, row.id) : null;
  };
  /** Reads a library again: with the program's file reading if there is one (that is not done at once), else from what was kept. */
  const reload = (ctx, lib) => {
    if (ctx.libraryFiles?.reload) { ctx.libraryFiles.reload(lib); return undefined; }
    return syncFromKept(ctx.doc, lib) ? undefined : 'CANCELLED';
  };
  register({
    id: 'outliner.lib_operation', en: 'Library Operation', ko: '라이브러리 작업', icon: 'link',
    props: [choice('type', 'Operation', '작업', 'RELOAD', ['DELETE', 'RELOCATE', 'RELOAD']), given('library', ''), keys],
    poll: (ctx) => (ctx.doc.libraries ?? []).length > 0,
    exec: (ctx, p) => {
      const lib = libraryOfRow(ctx, p);
      if (!lib) return 'CANCELLED';
      if (p.type === 'DELETE') { removeLibrary(ctx.doc, lib); return undefined; }
      if (p.type === 'RELOCATE') return ctx.libraryFiles?.relocate ? void ctx.libraryFiles.relocate(lib) : 'CANCELLED';
      return reload(ctx, lib);
    },
  });
  register({ id: 'outliner.lib_reload', en: 'Reload Library', ko: '라이브러리 다시 읽기', icon: 'link', props: [given('library', ''), keys], poll: (ctx) => (ctx.doc.libraries ?? []).length > 0, exec: (ctx, p) => { const lib = libraryOfRow(ctx, p); return lib ? reload(ctx, lib) : 'CANCELLED'; } });
  register({ id: 'outliner.lib_relocate', en: 'Relocate Library', ko: '라이브러리 위치 바꾸기', icon: 'link', undo: false, props: [given('library', ''), keys], poll: (ctx) => (ctx.doc.libraries ?? []).length > 0, exec: (ctx, p) => { const lib = libraryOfRow(ctx, p); return lib && ctx.libraryFiles?.relocate ? void ctx.libraryFiles.relocate(lib) : 'CANCELLED'; } });
  register({
    id: 'wm.lib_reload', en: 'Reload Library', ko: '라이브러리 다시 읽기', icon: 'link', props: [given('library', '')],
    poll: (ctx) => (ctx.doc.libraries ?? []).length > 0,
    exec: (ctx, p) => { const libs = p.library ? [findLibrary(ctx.doc, p.library)].filter(Boolean) : [...ctx.doc.libraries]; let n = 0; for (const lib of libs) if (reload(ctx, lib) !== 'CANCELLED') n++; return count(n); },
  });
  register({ id: 'wm.lib_relocate', en: 'Relocate Library', ko: '라이브러리 위치 바꾸기', icon: 'link', undo: false, props: [given('library', '')], poll: (ctx) => (ctx.doc.libraries ?? []).length > 0, exec: (ctx, p) => { const lib = findLibrary(ctx.doc, p.library) ?? ctx.doc.libraries[0]; return ctx.libraryFiles?.relocate ? void ctx.libraryFiles.relocate(lib) : 'CANCELLED'; } });
  register({ id: 'wm.link', en: 'Link...', ko: '링크...', icon: 'link', undo: false, props: [given('filepath', '')], exec: (ctx, p) => (ctx.libraryFiles?.link ? void ctx.libraryFiles.link(p.filepath || null) : 'CANCELLED') });
}

