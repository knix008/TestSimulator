// Three-way merge of documents for co-authoring (DOM-free, testable in Node).
//
//   merge3(base, mine, theirs, resolutions) → { doc, conflicts, fromTheirs }
//
// base   = the revision both sides started from (the last one this window synced with),
// mine   = this window's current document, theirs = the newer revision another person saved.
// Slides, elements, comments (and their replies) and animations are matched by id. A change made
// on one side only is taken; the same change on both sides is fine; different changes to the same
// field of the same element (or slide property) are a conflict. Conflicts default to "mine" until
// `resolutions[conflict.id]` says 'theirs' (or 'mine'). Order: if only one side reordered, its
// order wins; if both did, theirs, with my new items kept after their predecessor.

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** JSON with sorted keys, so equal values compare equal whatever their key order. */
export function stable(v) {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}
export const same = (a, b) => a === b || stable(a) === stable(b);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

class Merger {
  constructor(resolutions) {
    this.res = resolutions || {};
    this.conflicts = [];
    this.fromTheirs = 0;
  }

  /** One value: take the side that changed; both changed differently → conflict. */
  value(path, b, m, t, info) {
    if (same(m, t)) return clone(m);
    if (same(b, m)) { this.fromTheirs++; return clone(t); }
    if (same(b, t)) return clone(m);
    this.conflicts.push({ id: path, kind: 'edit', ...info, mine: clone(m), theirs: clone(t), base: clone(b) });
    if (this.res[path] === 'theirs') { this.fromTheirs++; return clone(t); }
    return clone(m);
  }

  /** Objects field by field; `special[key](path, b, m, t)` merges a field itself. */
  fields(path, b, m, t, info, special = {}) {
    b = b || {}; m = m || {}; t = t || {};
    const out = {};
    for (const k of new Set([...Object.keys(m), ...Object.keys(t), ...Object.keys(b)])) {
      const v = special[k] ? special[k](`${path}/${k}`, b[k], m[k], t[k]) : this.value(`${path}/${k}`, b[k], m[k], t[k], { ...info, key: k });
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  /** Lists of { id } items: add / delete / change / order. */
  list(path, bList, mList, tList, item, info = () => ({})) {
    bList = Array.isArray(bList) ? bList : []; mList = Array.isArray(mList) ? mList : []; tList = Array.isArray(tList) ? tList : [];
    const B = new Map(bList.map((x) => [x.id, x])), M = new Map(mList.map((x) => [x.id, x])), T = new Map(tList.map((x) => [x.id, x]));
    const kept = new Map();
    for (const id of new Set([...M.keys(), ...T.keys(), ...B.keys()])) {
      const b = B.get(id), m = M.get(id), t = T.get(id);
      const p = `${path}:${id}`;
      if (m && t) kept.set(id, item(p, b, m, t));
      else if (m && !t) {
        if (!b) kept.set(id, clone(m));                    // I added it
        else if (same(b, m)) this.fromTheirs++;            // they deleted it, I did not touch it
        else {                                             // they deleted it, I changed it
          this.conflicts.push({ id: `${p}/deleted`, kind: 'deletedTheirs', ...info(m), mine: clone(m), theirs: null });
          if (this.res[`${p}/deleted`] === 'theirs') this.fromTheirs++; else kept.set(id, clone(m));
        }
      } else if (t && !m) {
        if (!b) { kept.set(id, clone(t)); this.fromTheirs++; } // they added it
        else if (same(b, t)) { /* I deleted it */ }
        else {                                             // I deleted it, they changed it
          this.conflicts.push({ id: `${p}/deleted`, kind: 'deletedMine', ...info(t), mine: null, theirs: clone(t) });
          if (this.res[`${p}/deleted`] === 'theirs') { kept.set(id, clone(t)); this.fromTheirs++; }
        }
      }
    }
    // order
    const ids = (l) => l.map((x) => x.id);
    const bo = ids(bList), mo = ids(mList), to = ids(tList);
    let order;
    if (same(mo.filter((id) => B.has(id)), bo.filter((id) => M.has(id))) || same(mo, bo)) order = [...to];
    else if (same(to.filter((id) => B.has(id)), bo.filter((id) => T.has(id)))) order = [...mo];
    else order = [...to];
    // my additions (and anything else kept) go after their predecessor in my order
    for (let i = 0; i < mo.length; i++) {
      const id = mo[i];
      if (order.includes(id)) continue;
      let at = 0;
      for (let j = i - 1; j >= 0; j--) { const k = order.indexOf(mo[j]); if (k >= 0) { at = k + 1; break; } }
      order.splice(at, 0, id);
    }
    // the case "only theirs reordered" still has to place my additions (done above); now drop gone ids
    const out = [];
    for (const id of order) if (kept.has(id) && !out.some((x) => x.id === id)) out.push(kept.get(id));
    for (const [id, v] of kept) if (!out.some((x) => x.id === id)) out.push(v);
    return out;
  }
}

/**
 * Element: field by field. A group's children are merged as a list of elements (recursively, by
 * id); a table's rows cell by cell (each cell field by field: text, fill, spans …) while the
 * table keeps the same rows × columns on every side — after a row / column was inserted or
 * deleted on one side, that side's rows are taken whole (or it is a conflict when both changed).
 */
function mergeElement(M, slideId) {
  const fn = (path, b, m, t) => {
    const info = { scope: 'element', slideId, elId: m.id, name: m.name || m.type };
    return M.fields(path, b, m, t, info, {
      children: (p, bb, mm, tt) => (Array.isArray(mm) && Array.isArray(tt)
        ? M.list(p, bb, mm, tt, fn, (e) => ({ scope: 'element', slideId, elId: e.id, name: e.name || e.type }))
        : M.value(p, bb, mm, tt, { ...info, key: 'children' })),
      rows: (p, bb, mm, tt) => mergeRows(M, p, bb, mm, tt, info),
    });
  };
  return fn;
}
const shape = (rows) => (Array.isArray(rows) ? rows.map((r) => (r.cells || []).length).join(',') : '');
function mergeRows(M, path, b, m, t, info) {
  if (!Array.isArray(m) || !Array.isArray(t) || !Array.isArray(b) || shape(b) !== shape(m) || shape(b) !== shape(t)) {
    return M.value(path, b, m, t, { ...info, key: 'rows' });
  }
  return m.map((row, i) => M.fields(`${path}/r${i}`, b[i], row, t[i], { ...info, key: 'rows' }, {
    cells: (p, bc, mc, tc) => mc.map((cell, j) => M.fields(`${p}/c${j}`, bc[j], cell, tc[j], { ...info, key: `cell ${i + 1},${j + 1}`, row: i, col: j })),
  }));
}
function mergeComment(M, slideId) {
  return (path, b, m, t) => M.fields(path, b, m, t, { scope: 'comment', slideId, commentId: m.id }, {
    replies: (p, bb, mm, tt) => M.list(p, bb, mm, tt, (pp, b3, m3, t3) => M.fields(pp, b3, m3, t3, { scope: 'comment', slideId, commentId: m.id })),
  });
}

function mergeSlide(M) {
  return (path, b, m, t) => {
    const slideId = m.id;
    const info = { scope: 'slide', slideId };
    return M.fields(path, b, m, t, info, {
      elements: (p, bb, mm, tt) => M.list(p, bb, mm, tt, mergeElement(M, slideId), (e) => ({ scope: 'element', slideId, elId: e.id, name: e.name || e.type })),
      comments: (p, bb, mm, tt) => M.list(p, bb, mm, tt, mergeComment(M, slideId), (c) => ({ scope: 'comment', slideId, commentId: c.id })),
      animations: (p, bb, mm, tt) => M.list(p, bb, mm, tt, (pp, b3, m3, t3) => M.fields(pp, b3, m3, t3, { scope: 'slide', slideId, key: 'animations' }), () => ({ scope: 'slide', slideId, key: 'animations' })),
    });
  };
}

export function merge3(base, mine, theirs, resolutions = {}) {
  const M = new Merger(resolutions);
  base = base || {};
  const doc = M.fields('doc', base, mine, theirs, { scope: 'doc' }, {
    slides: (p, b, m, t) => M.list('s', b, m, t, mergeSlide(M), (s) => ({ scope: 'slide', slideId: s.id })),
    master: (p, b, m, t) => M.fields(p, b, m, t, { scope: 'master' }, {
      elements: (pp, bb, mm, tt) => M.list('master', bb, mm, tt, mergeElement(M, '__master'), (e) => ({ scope: 'element', slideId: '__master', elId: e.id, name: e.name || e.type })),
    }),
    // media: everything either side uses (bytes travel separately)
    media: (p, b, m, t) => ({ ...(clone(t) || {}), ...(clone(m) || {}) }),
    modified: (p, b, m, t) => (String(m || '') > String(t || '') ? m : t),
    properties: (p, b, m, t) => M.fields(p, b, m, t, { scope: 'doc', key: 'properties' }, {
      // bookkeeping, never a conflict
      editMinutes: (pp, bb, mm, tt) => Math.max(Number(mm) || 0, Number(tt) || 0),
      lastModifiedBy: (pp, bb, mm, tt) => (same(bb, mm) ? tt : mm),
    }),
  });
  return { doc, conflicts: M.conflicts, fromTheirs: M.fromTheirs };
}

/** A short description of where a conflict is, for the conflict dialog. */
export function conflictWhere(c, doc) {
  const n = c.slideId && doc?.slides ? doc.slides.findIndex((s) => s.id === c.slideId) + 1 : 0;
  return { slide: n || null, element: c.name || null, key: c.key || null };
}
