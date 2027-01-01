// Quick parts (AutoText): pieces of a document kept under a name and a category, on this computer. The
// dialog window, the menus and the key that inserts a part by its typed name all read them from here.

const STORE = 'myomnidocs.quickparts';
export const PART_LIMIT = 4_000_000;

const read = () => { try { const v = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '[]'); return Array.isArray(v) ? v.filter((p) => p && typeof p.name === 'string' && typeof p.html === 'string') : []; } catch { return []; } };
function write(list) {
  const text = JSON.stringify(list);
  if (text.length > PART_LIMIT) throw new Error('QUICKPART_FULL');
  try { globalThis.localStorage?.setItem(STORE, text); } catch { throw new Error('QUICKPART_FULL'); }
}

/** HTML from a file or the clipboard without anything that runs. */
export function safeHtml(html) {
  const holder = new DOMParser().parseFromString(String(html ?? ''), 'text/html').body;
  for (const el of holder.querySelectorAll('script, iframe, object, embed, link, meta, style, form')) el.remove();
  for (const el of holder.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) if (/^on/i.test(name) || /^(href|src)$/i.test(name) && /^\s*(javascript|vbscript):/i.test(value)) el.removeAttribute(name);
  }
  return holder.innerHTML;
}

/** Every part, by category and name. */
export const quickParts = () => read().sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
export const partCategories = () => [...new Set(read().map((p) => p.category).filter(Boolean))].sort();

/** Keeps a part (one with the same name and category is replaced) → it. */
export function savePart({ name, category = '', html, id = '' }) {
  const part = { id: id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: String(name ?? '').trim().slice(0, 60), category: String(category ?? '').trim().slice(0, 40), html: String(html ?? '') };
  if (!part.name || !part.html) return null;
  const list = read();
  const same = list.findIndex((p) => p.id === part.id || p.name === part.name && p.category === part.category);
  if (same >= 0) { part.id = list[same].id; list[same] = part; } else list.push(part);
  write(list);
  return part;
}
export function removePart(id) { write(read().filter((p) => p.id !== id)); }

/** The part whose name ends `text` (what is typed before the caret): the longest name; null: none. */
export function partAtEnd(text) {
  const typed = String(text ?? '').toLowerCase();
  let best = null;
  for (const p of read()) {
    const name = p.name.toLowerCase();
    if (!typed.endsWith(name) || best && best.name.length >= name.length) continue;
    // A Latin name is a word of its own ("addr" is not in "paddr").
    const before = typed[typed.length - name.length - 1];
    if (before && /[a-z0-9]/.test(before) && /[a-z0-9]/.test(name[0])) continue;
    best = p;
  }
  return best;
}

export const exportParts = () => JSON.stringify({ app: 'MyOmniDocs', kind: 'quickparts', version: 1, parts: read().map(({ name, category, html }) => ({ name, category, html })) }, null, 2);
/** Adds the parts of an exported file → how many. */
export function importParts(text) {
  const data = JSON.parse(text);
  if (data?.kind !== 'quickparts' || !Array.isArray(data.parts)) throw new Error('QUICKPART_FILE');
  let n = 0;
  for (const p of data.parts) if (savePart({ name: p?.name, category: p?.category, html: safeHtml(p?.html) })) n += 1;
  return n;
}
