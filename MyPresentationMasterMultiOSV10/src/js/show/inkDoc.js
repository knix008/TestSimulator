// Ink in the document (show package): Review › Delete All Ink (this slide / all slides) — one
// undoable change that also drops the ink objects' animations. DOM-free.

/** Remove every `ink` element (also inside groups) from the given slides (all when omitted). */
export function removeInk(doc, slideIds = null) {
  let n = 0;
  const strip = (list) => list.filter((e) => {
    if (e.type === 'ink') { n++; return false; }
    if (e.type === 'group') e.children = strip(e.children || []);
    return true;
  });
  for (const s of doc.slides) {
    if (slideIds && !slideIds.includes(s.id)) continue;
    const before = new Set();
    const walk = (l) => { for (const e of l || []) { before.add(e.id); if (e.type === 'group') walk(e.children); } };
    walk(s.elements);
    s.elements = strip(s.elements);
    const after = new Set();
    const walk2 = (l) => { for (const e of l || []) { after.add(e.id); if (e.type === 'group') walk2(e.children); } };
    walk2(s.elements);
    s.animations = (s.animations || []).filter((a) => !before.has(a.target) || after.has(a.target));
  }
  return n;
}
/** store.change wrapper (undoable, marks the document changed). */
export function deleteAllInk(store, label, slideIds = null) {
  let n = 0;
  store.change(label, (doc) => { n = removeInk(doc, slideIds); });
  return n;
}
