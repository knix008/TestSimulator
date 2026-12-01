// Custom shows, slide ranges and ink → freeform (DOM-free, testable in Node).
import { uid } from '../core/util.js';
import { makeElement } from '../core/model.js';

/** A new custom show { id, name, slides: [slideId] }. */
export function makeCustomShow(name, slideIds = []) { return { id: uid('cs'), name: name || 'Custom Show', slides: [...slideIds] }; }

/** Copy of a custom show with a new id and "Copy of …" name. */
export function copyCustomShow(cs, prefix = 'Copy of') { return { id: uid('cs'), name: `${prefix} ${cs.name}`, slides: [...cs.slides] }; }

/** Remove slide ids that no longer exist (after deleting slides). */
export function pruneCustomShows(doc) {
  const ids = new Set(doc.slides.map((s) => s.id));
  for (const cs of doc.customShows || []) cs.slides = cs.slides.filter((id) => ids.has(id));
}

/**
 * Slide indices a show plays (Set Up Show › Show slides, or a custom show), or null = all
 * visible slides. `customShow` (id) wins over the document's range.
 */
export function showOrder(doc, { customShow = null, range = null } = {}) {
  const r = range || doc.settings?.range || { kind: 'all' };
  const csId = customShow || (r.kind === 'custom' ? r.show : null);
  if (csId) {
    const cs = (doc.customShows || []).find((x) => x.id === csId);
    if (cs) { const o = cs.slides.map((id) => doc.slides.findIndex((s) => s.id === id)).filter((i) => i >= 0); if (o.length) return o; }
    return null;
  }
  if (r.kind === 'range') {
    const n = doc.slides.length;
    const a = Math.max(1, Math.min(n, Number(r.from) || 1)), b = Math.max(a, Math.min(n, Number(r.to) || n));
    const o = [];
    for (let i = a - 1; i <= b - 1; i++) if (!doc.slides[i].hidden) o.push(i);
    return o.length ? o : null;
  }
  return null;
}

/** Ink strokes of the slide show → freeform elements (Keep ink annotations). */
export function inkToFreeforms(strokes) {
  const out = [];
  for (const s of strokes || []) {
    if (!s.pts || s.pts.length < 2) continue;
    const w = s.width || 5;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of s.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
    const path = s.pts.map((p, i) => `${i ? 'L' : 'M'}${Math.round(((p.x - x0) / bw) * 1000)} ${Math.round(((p.y - y0) / bh) * 1000)}`).join(' ');
    const hl = s.kind === 'highlighter';
    const color = /^#[0-9a-f]{6}$/i.test(s.color) ? `${s.color}${hl ? '73' : ''}` : s.color;
    out.push(makeElement('freeform', { name: hl ? 'Highlighter' : 'Ink', x: x0, y: y0, w: bw, h: bh, path, closed: false, ink: true, line: { color, width: w, dash: 'solid', head: 'none', tail: 'none' } }));
  }
  return out;
}
