// Compare presentations (Review › Compare): the differences between the open presentation and a
// revised one, as a list of changes that can be accepted (applied to the open one) or rejected.
// DOM-free (unit-tested in Node).
//
// Slides and elements are matched by id first (copies of the same deck), then — for decks that
// went through another program and came back with new ids — slides by title / content similarity and
// elements by name, by text and by kind + nearest position.
import { stable, same } from './merge.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export function textOf(el) {
  if (!el) return '';
  if (el.text?.paragraphs) return el.text.paragraphs.map((p) => (p.runs || []).map((r) => r.text || '').join('')).join('\n');
  if (el.type === 'table') return (el.rows || []).map((r) => (r.cells || []).map((c) => textOf(c)).join('\t')).join('\n');
  if (el.type === 'group') return (el.children || []).map(textOf).join('\n');
  return '';
}
function slideTitle(s) {
  const t = (s.elements || []).find((e) => e.placeholder === 'title');
  return textOf(t).trim();
}
function slideText(s) { return (s.elements || []).map(textOf).join(' ').trim(); }
function similarity(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const A = new Set(a.toLowerCase().split(/\s+/).filter(Boolean)), Bs = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  let n = 0;
  for (const w of A) if (Bs.has(w)) n++;
  return (2 * n) / (A.size + Bs.size || 1);
}

/** Pairs [curSlide, otherSlide] (either may be null). */
export function matchSlides(cur, other) {
  const pairs = new Map(); // other id → cur slide
  const usedCur = new Set();
  const curById = new Map(cur.slides.map((s) => [s.id, s]));
  for (const s of other.slides) if (curById.has(s.id)) { pairs.set(s.id, curById.get(s.id)); usedCur.add(s.id); }
  // copies of the same deck share ids: what is unmatched then really was added / removed
  if (pairs.size && pairs.size >= Math.min(cur.slides.length, other.slides.length) / 2) return pairs;
  // the rest by similarity (title weighs most, then all text, then position)
  const restO = other.slides.filter((s) => !pairs.has(s.id));
  const restC = cur.slides.filter((s) => !usedCur.has(s.id));
  const cand = [];
  for (const o of restO) for (const c of restC) {
    const pos = 1 - Math.abs(other.slides.indexOf(o) / Math.max(1, other.slides.length) - cur.slides.indexOf(c) / Math.max(1, cur.slides.length));
    const score = 0.55 * similarity(slideTitle(o), slideTitle(c)) + 0.35 * similarity(slideText(o), slideText(c)) + 0.1 * pos + (o.layout === c.layout ? 0.05 : 0);
    if (score >= 0.5) cand.push({ o, c, score });
  }
  cand.sort((a, b) => b.score - a.score);
  for (const { o, c } of cand) if (!pairs.has(o.id) && !usedCur.has(c.id)) { pairs.set(o.id, c); usedCur.add(c.id); }
  return pairs;
}

/** Pairs other element id → cur element. */
export function matchElements(curList, otherList) {
  const pairs = new Map();
  const used = new Set();
  const take = (o, c) => { pairs.set(o.id, c); used.add(c.id); };
  const byId = new Map(curList.map((e) => [e.id, e]));
  for (const o of otherList) { const c = byId.get(o.id); if (c && c.type === o.type) take(o, c); }
  if (pairs.size && pairs.size >= Math.min(curList.length, otherList.length) / 2) return pairs;
  const free = () => curList.filter((c) => !used.has(c.id));
  for (const o of otherList) if (!pairs.has(o.id) && o.placeholder) { const c = free().find((x) => x.placeholder === o.placeholder && x.type === o.type); if (c) take(o, c); }
  for (const o of otherList) if (!pairs.has(o.id) && o.name) { const l = free().filter((x) => x.name === o.name && x.type === o.type); if (l.length === 1) take(o, l[0]); }
  for (const o of otherList) if (!pairs.has(o.id) && textOf(o)) { const c = free().find((x) => x.type === o.type && textOf(x) === textOf(o)); if (c) take(o, c); }
  for (const o of otherList) {
    if (pairs.has(o.id)) continue;
    let best = null, bd = Infinity;
    for (const c of free()) {
      if (c.type !== o.type || (c.type === 'shape' && c.shape !== o.shape)) continue;
      const d = Math.hypot(c.x - o.x, c.y - o.y) + Math.abs(c.w - o.w) + Math.abs(c.h - o.h);
      if (d < bd) { bd = d; best = c; }
    }
    if (best && bd < 400) take(o, best);
  }
  return pairs;
}

const GEOM = ['x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV'];
const IGNORE = new Set(['id', 'match']);
/** Text body without the characters: run / paragraph formatting only. */
function textFormat(text) {
  if (!text?.paragraphs) return text;
  return { ...text, paragraphs: text.paragraphs.map((p) => ({ ...p, runs: (p.runs || []).map(({ text: _t, ...r }) => r) })) };
}
function formatOf(el) {
  const out = {};
  for (const [k, v] of Object.entries(el)) if (!GEOM.includes(k) && !IGNORE.has(k) && k !== 'text' && k !== 'name') out[k] = v;
  if (el.text) out.text = textFormat(el.text);
  return out;
}

const SLIDE_PROPS = [['notes', 'notes'], ['layout', 'layout'], ['background', 'background'], ['transition', 'transition'], ['animations', 'animations'], ['hidden', 'hidden'], ['hideMaster', 'background']];

/**
 * The changes that turn `cur` into `other`:
 * [{ id, kind, slideId, slideNo, elId, name, detail, data }] where kind is one of
 * slideAdded slideRemoved slideMoved notes layout background transition animations hidden
 * elementAdded elementRemoved elementMoved textChanged formatChanged theme size title master.
 * `slideId` / `elId` are ids in `cur` (for added ones: in `other`).
 */
export function comparePresentations(cur, other) {
  const changes = [];
  let n = 0;
  const add = (c) => changes.push({ id: `c${++n}`, ...c });
  const pairs = matchSlides(cur, other);
  const matchedCur = new Set([...pairs.values()].map((s) => s.id));
  // document
  if (!same(cur.theme, other.theme)) add({ kind: 'theme', data: clone(other.theme), detail: other.theme?.name || '' });
  if (!same(cur.size, other.size)) add({ kind: 'size', data: clone(other.size), detail: `${other.size.w}×${other.size.h}` });
  if ((cur.title || '') !== (other.title || '')) add({ kind: 'title', data: other.title || '', detail: other.title || '' });
  if (!same(cur.masters || cur.master, other.masters || other.master)) add({ kind: 'master', data: clone(other.masters || other.master) });   // package master: every master and layout
  // removed slides
  cur.slides.forEach((s, i) => { if (!matchedCur.has(s.id)) add({ kind: 'slideRemoved', slideId: s.id, slideNo: i + 1, detail: slideTitle(s) }); });
  // added slides (placed after the slide before them in `other`)
  other.slides.forEach((s, i) => {
    if (pairs.has(s.id)) return;
    let after = null;
    for (let j = i - 1; j >= 0; j--) { const c = pairs.get(other.slides[j].id); if (c) { after = c.id; break; } }
    add({ kind: 'slideAdded', slideId: s.id, slideNo: i + 1, after, data: clone(s), detail: slideTitle(s) });
  });
  // moved slides: matched slides outside the longest increasing run of positions
  const seq = other.slides.filter((s) => pairs.has(s.id)).map((s) => ({ o: s, c: pairs.get(s.id), ci: cur.slides.indexOf(pairs.get(s.id)) }));
  const keep = lis(seq.map((x) => x.ci));
  seq.forEach((x, k) => {
    if (keep.has(k)) return;
    let after = null;
    for (let j = k - 1; j >= 0; j--) { after = seq[j].c.id; break; }
    add({ kind: 'slideMoved', slideId: x.c.id, slideNo: other.slides.indexOf(x.o) + 1, after, detail: slideTitle(x.c) });
  });
  // per slide
  for (const o of other.slides) {
    const c = pairs.get(o.id);
    if (!c) continue;
    const slideNo = cur.slides.indexOf(c) + 1;
    const done = new Set();
    for (const [k, kind] of SLIDE_PROPS) {
      if (done.has(kind) || same(c[k], o[k])) continue;
      done.add(kind);
      const data = kind === 'background' ? { background: clone(o.background), hideMaster: !!o.hideMaster } : clone(o[k]);
      add({ kind, slideId: c.id, slideNo, data, detail: kind === 'notes' ? String(o.notes || '').slice(0, 60) : '' });
    }
    const ep = matchElements(c.elements, o.elements);
    const matched = new Set([...ep.values()].map((e) => e.id));
    c.elements.forEach((e) => { if (!matched.has(e.id)) add({ kind: 'elementRemoved', slideId: c.id, slideNo, elId: e.id, name: e.name || e.type, detail: textOf(e).slice(0, 60) }); });
    o.elements.forEach((e, i) => {
      const ce = ep.get(e.id);
      if (!ce) {
        let after = null;
        for (let j = i - 1; j >= 0; j--) { const x = ep.get(o.elements[j].id); if (x) { after = x.id; break; } }
        add({ kind: 'elementAdded', slideId: c.id, slideNo, elId: e.id, name: e.name || e.type, after, data: clone(e), detail: textOf(e).slice(0, 60) });
        return;
      }
      if (GEOM.some((g) => !same(ce[g], e[g]))) add({ kind: 'elementMoved', slideId: c.id, slideNo, elId: ce.id, name: ce.name || ce.type, data: Object.fromEntries(GEOM.map((g) => [g, e[g]])) });
      if (textOf(ce) !== textOf(e)) add({ kind: 'textChanged', slideId: c.id, slideNo, elId: ce.id, name: ce.name || ce.type, data: clone(e.text ?? (e.type === 'table' ? e.rows : e.children)), detail: `${textOf(ce).slice(0, 40)} → ${textOf(e).slice(0, 40)}` });
      else if (stable(formatOf(ce)) !== stable(formatOf(e))) add({ kind: 'formatChanged', slideId: c.id, slideNo, elId: ce.id, name: ce.name || ce.type, data: clone(formatOf(e)) });
      else if (e.text && ce.text && stable(ce.text) !== stable(e.text)) add({ kind: 'formatChanged', slideId: c.id, slideNo, elId: ce.id, name: ce.name || ce.type, data: clone(formatOf(e)) });
    });
  }
  return changes;
}

/** Indexes (into arr) of one longest strictly increasing subsequence. */
function lis(arr) {
  const n = arr.length;
  const len = new Array(n).fill(1), prev = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (arr[j] < arr[i] && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
  let best = -1;
  for (let i = 0; i < n; i++) if (best < 0 || len[i] > len[best]) best = i;
  const out = new Set();
  for (let i = best; i >= 0; i = prev[i]) out.add(i);
  return out;
}

const findSlide = (doc, id) => doc.slides.find((s) => s.id === id);
function findEl(list, id) {
  for (const e of list || []) { if (e.id === id) return { el: e, list }; if (e.type === 'group') { const r = findEl(e.children, id); if (r) return r; } }
  return null;
}

/**
 * Applies one change to `doc` (in place). Returns an undo record for revertChange, or null when the
 * change no longer applies (its slide / element is gone).
 */
export function applyChange(doc, c) {
  switch (c.kind) {
    case 'theme': { const prev = clone(doc.theme); doc.theme = clone(c.data); return { prev }; }
    case 'size': { const prev = clone(doc.size); doc.size = clone(c.data); return { prev }; }
    case 'title': { const prev = doc.title; doc.title = c.data; return { prev }; }
    case 'master': { const prev = clone(doc.masters || doc.master); if (Array.isArray(c.data) && doc.masters) doc.masters = clone(c.data); else doc.master = clone(c.data); return { prev }; }
    case 'slideRemoved': {
      const i = doc.slides.findIndex((s) => s.id === c.slideId);
      if (i < 0 || doc.slides.length <= 1) return null;
      const [prev] = doc.slides.splice(i, 1);
      return { prev, index: i };
    }
    case 'slideAdded': {
      if (findSlide(doc, c.slideId)) return null;
      const s = clone(c.data);
      const at = c.after ? doc.slides.findIndex((x) => x.id === c.after) + 1 : 0;
      doc.slides.splice(Math.max(0, at), 0, s);
      return { added: s.id };
    }
    case 'slideMoved': {
      const i = doc.slides.findIndex((s) => s.id === c.slideId);
      if (i < 0) return null;
      const [s] = doc.slides.splice(i, 1);
      const at = c.after ? doc.slides.findIndex((x) => x.id === c.after) + 1 : 0;
      doc.slides.splice(Math.max(0, at), 0, s);
      return { index: i };
    }
    default: break;
  }
  const s = findSlide(doc, c.slideId);
  if (!s) return null;
  switch (c.kind) {
    case 'notes': case 'layout': case 'transition': case 'animations': case 'hidden': {
      const prev = clone(s[c.kind]); s[c.kind] = clone(c.data); return { prev };
    }
    case 'background': {
      const prev = { background: clone(s.background), hideMaster: !!s.hideMaster };
      s.background = clone(c.data.background); s.hideMaster = c.data.hideMaster; return { prev };
    }
    case 'elementRemoved': {
      const f = findEl(s.elements, c.elId);
      if (!f) return null;
      const index = f.list.indexOf(f.el);
      f.list.splice(index, 1);
      return { prev: f.el, index, top: f.list === s.elements };
    }
    case 'elementAdded': {
      if (findEl(s.elements, c.elId)) return null;
      const at = c.after ? s.elements.findIndex((x) => x.id === c.after) + 1 : 0;
      s.elements.splice(Math.max(0, at), 0, clone(c.data));
      return { added: c.elId };
    }
    default: break;
  }
  const f = findEl(s.elements, c.elId);
  if (!f) return null;
  const prev = clone(f.el);
  if (c.kind === 'elementMoved') Object.assign(f.el, clone(c.data));
  else if (c.kind === 'textChanged') { if (f.el.type === 'table') f.el.rows = clone(c.data); else if (f.el.type === 'group') f.el.children = clone(c.data); else f.el.text = clone(c.data); }
  else if (c.kind === 'formatChanged') {
    const keepText = f.el.text;
    for (const k of Object.keys(f.el)) if (!GEOM.includes(k) && !IGNORE.has(k) && k !== 'name' && k !== 'text') delete f.el[k];
    Object.assign(f.el, clone(c.data));
    if (keepText && c.data.text) {
      // formatting from the revision, characters kept
      const fmt = c.data.text;
      f.el.text = { ...fmt, paragraphs: fmt.paragraphs.map((p, i) => ({ ...p, runs: p.runs.map((r, j) => ({ ...r, text: keepText.paragraphs[i]?.runs?.[j]?.text ?? '' })) })) };
    } else if (keepText) f.el.text = keepText;
  }
  return { prev, el: true };
}

/** Undoes applyChange with its record. */
export function revertChange(doc, c, rec) {
  if (!rec) return;
  switch (c.kind) {
    case 'theme': doc.theme = rec.prev; return;
    case 'size': doc.size = rec.prev; return;
    case 'title': doc.title = rec.prev; return;
    case 'master': if (Array.isArray(rec.prev) && doc.masters) doc.masters = rec.prev; else doc.master = rec.prev; return;
    case 'slideRemoved': doc.slides.splice(Math.min(rec.index, doc.slides.length), 0, rec.prev); return;
    case 'slideAdded': doc.slides = doc.slides.filter((s) => s.id !== rec.added); return;
    case 'slideMoved': {
      const i = doc.slides.findIndex((s) => s.id === c.slideId);
      if (i < 0) return;
      const [s] = doc.slides.splice(i, 1);
      doc.slides.splice(Math.min(rec.index, doc.slides.length), 0, s);
      return;
    }
    default: break;
  }
  const s = findSlide(doc, c.slideId);
  if (!s) return;
  if (['notes', 'layout', 'transition', 'animations', 'hidden'].includes(c.kind)) { s[c.kind] = rec.prev; return; }
  if (c.kind === 'background') { s.background = rec.prev.background; s.hideMaster = rec.prev.hideMaster; return; }
  if (c.kind === 'elementRemoved') { s.elements.splice(Math.min(rec.index, s.elements.length), 0, rec.prev); return; }
  if (c.kind === 'elementAdded') { const f = findEl(s.elements, rec.added); if (f) f.list.splice(f.list.indexOf(f.el), 1); return; }
  const f = findEl(s.elements, c.elId);
  if (f) f.list[f.list.indexOf(f.el)] = rec.prev;
}

/** Media ids a change brings in from the revised document. */
export function changeMedia(c) {
  const ids = new Set();
  const visit = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(visit); return; }
    for (const [k, x] of Object.entries(v)) { if ((k === 'media' || k === 'poster' || k === 'audio') && typeof x === 'string') ids.add(x); else visit(x); }
  };
  visit(c.data);
  return ids;
}
