// Package textmore — the outline (Outline View) as rows over the document, and the outline edits
// (DOM-free, unit-tested). A slide shows its title as one row ("t:<slide>") followed by one row per
// paragraph of every text placeholder ("p:<slide>:<element>:<index>"), PowerPoint's order.
//   outlineRows(doc)                 → rows [{ key, slideId, kind, elId, pi, level, para }]
//   splitRow(doc, key, left, right)  Enter: body → new paragraph; title → new slide
//   demote / promote(doc, key)       Tab / Shift+Tab (title ↔ body: merges / splits slides)
//   moveRow(doc, key, dir)           Alt+Shift+Up / Down (paragraphs; a title row moves its slide)
//   mergeWithPrevious(doc, key)      Backspace at the start of a row
//   insertOutline(doc, key, items)   paste of outline text (items: [{ level: -1 title | 0.., text }])
//   moveParagraphTo / moveSlideBefore    drag and drop
// Every edit returns the key of the row to focus next (and the caret: 'start' | 'end' | offset).
import { makeSlide, makeElement, layoutElements, titleElement, textBody, paragraph, slideIndex } from '../core/model.js';
import { deepClone, uid } from '../core/util.js';
import { notesBodyOf, setNotesBody } from './notesModel.js';

const NOT_BODY = /^(title|picture\d*|number|date|footer|header|sldNum|dt|ftr|ctrTitle)$/;
export const isBodyPh = (e) => !!e?.placeholder && !NOT_BODY.test(e.placeholder) && !!e.text?.paragraphs && e.type !== 'table';

export function bodyElements(slide) { return (slide.elements || []).filter(isBodyPh); }
export function titleOf(slide) {
  const t = (slide.elements || []).find((e) => e.placeholder === 'title' && e.text);
  return t || titleElement(slide);
}
const runsText = (runs) => (runs || []).map((r) => r.text).join('');
const cleanRunProps = (r) => { const { text, field, math, ...rest } = r || {}; return rest; };

export function outlineRows(doc) {
  const rows = [];
  for (const s of doc.slides) {
    const t = titleOf(s);
    rows.push({ key: `t:${s.id}`, slideId: s.id, kind: 'title', elId: t?.id || null, pi: 0, level: -1 });
    for (const e of bodyElements(s)) {
      if (e === t) continue;
      e.text.paragraphs.forEach((p, i) => rows.push({ key: `p:${s.id}:${e.id}:${i}`, slideId: s.id, kind: 'body', elId: e.id, pi: i, level: p.level || 0, para: p }));
    }
  }
  return rows;
}
export function parseKey(key) {
  const [k, sid, eid, pi] = String(key).split(':');
  return { kind: k === 't' ? 'title' : 'body', slideId: sid, elId: eid || null, pi: pi == null ? 0 : Number(pi) };
}
const slideById = (doc, id) => doc.slides.find((s) => s.id === id);
const elById = (slide, id) => slide?.elements.find((e) => e.id === id);

/** The title row as one paragraph: the title's paragraphs joined with line breaks. */
export function titleRuns(slide) {
  const t = titleOf(slide);
  if (!t) return [{ text: '' }];
  const out = [];
  t.text.paragraphs.forEach((p, i) => {
    if (i) out.push({ ...cleanRunProps(p.runs[0]), text: '\n' });
    out.push(...p.runs.map((r) => deepClone(r)));
  });
  return out.length ? out : [{ text: '' }];
}

/** A title placeholder for a slide that has none (free-text decks, blank layouts). */
export function ensureTitle(doc, slide) {
  let t = titleOf(slide);
  if (t) return t;
  const proto = layoutElements('title-only', doc.size, doc.theme).find((e) => e.placeholder === 'title');
  t = makeElement('text', { ...proto, id: uid('e') });
  slide.elements.push(t);
  return t;
}
export function setTitleRuns(doc, slide, runs) {
  const t = ensureTitle(doc, slide);
  const p0 = t.text.paragraphs[0] || paragraph('');
  const r0 = cleanRunProps(p0.runs[0]);
  const list = (runs && runs.length ? runs : [{ text: '' }]).map((r) => ({ ...r0, ...deepClone(r) }));
  const { runs: _old, ...pp } = p0;
  t.text.paragraphs = [{ ...deepClone(pp), runs: list }];
  return t;
}
/** A body placeholder for a slide that has none. */
export function ensureBody(doc, slide) {
  const b = bodyElements(slide).filter((e) => e !== titleOf(slide));
  if (b.length) return b.at(-1);
  const proto = layoutElements('title-content', doc.size, doc.theme).find((e) => e.placeholder === 'body');
  const e = makeElement('text', { ...proto, id: uid('e') });
  e.text.paragraphs = [];
  slide.elements.push(e);
  return e;
}
function protoPara(el, level = 0) {
  const ps = el.text.paragraphs;
  const p = ps.find((x) => (x.level || 0) === level) || ps[0];
  if (p) return { ...deepClone({ ...p, runs: [] }), level, runs: [{ ...cleanRunProps(p.runs[0]), text: '' }] };
  return paragraph('', { level, bullet: { type: 'char', char: '•' }, spaceBefore: 6 }, { color: 'theme:text' });
}
function makePara(el, level, runs) {
  const p = protoPara(el, level);
  const r0 = p.runs[0];
  p.runs = (runs && runs.length ? runs : [{ text: '' }]).map((r) => ({ ...r0, ...deepClone(r) }));
  p.level = level;
  return p;
}
function newSlideAfter(doc, cur) {
  const hasTitleBody = !!titleOf(cur) && bodyElements(cur).some((e) => e.placeholder !== 'title');
  const s = makeSlide(doc, hasTitleBody ? cur.layout : 'title-content', cur.master ? { master: cur.master } : {});
  const i = slideIndex(doc, cur.id);
  doc.slides.splice(i + 1, 0, s);
  return s;
}
const firstBodyKey = (s) => { const b = bodyElements(s).find((e) => e !== titleOf(s)); return b && b.text.paragraphs.length ? `p:${s.id}:${b.id}:0` : null; };

/** Enter: `left` / `right` are the runs before / after the caret. */
export function splitRow(doc, key, left, right, { ctrl = false } = {}) {
  const k = parseKey(key);
  const s = slideById(doc, k.slideId);
  if (!s) return null;
  if (k.kind === 'title') {
    if (ctrl) {
      // Ctrl+Enter in a title: go on with the first bullet of the slide
      setTitleRuns(doc, s, [...left, ...right]);
      const b = ensureBody(doc, s);
      b.text.paragraphs.unshift(makePara(b, 0, []));
      return { key: `p:${s.id}:${b.id}:0`, caret: 'start' };
    }
    setTitleRuns(doc, s, left);
    const ns = newSlideAfter(doc, s);
    setTitleRuns(doc, ns, right);
    // a fresh slide keeps its empty body placeholder (PowerPoint), the cursor goes to its title
    return { key: `t:${ns.id}`, caret: 'start' };
  }
  const e = elById(s, k.elId);
  if (!e) return null;
  const p = e.text.paragraphs[k.pi];
  if (ctrl) {
    // Ctrl+Enter in a bullet: a new slide after this one
    const ns = newSlideAfter(doc, s);
    return { key: `t:${ns.id}`, caret: 'start' };
  }
  p.runs = left.length ? left.map((r) => ({ ...deepClone(r) })) : [{ ...cleanRunProps(p.runs[0]), text: '' }];
  const np = { ...deepClone({ ...p, runs: [] }), runs: (right.length ? right : [{ ...cleanRunProps(p.runs[0]), text: '' }]).map((r) => deepClone(r)) };
  e.text.paragraphs.splice(k.pi + 1, 0, np);
  return { key: `p:${s.id}:${e.id}:${k.pi + 1}`, caret: 'start' };
}

/** Tab: a bullet goes one level deeper; a title becomes a bullet of the slide before (the slides merge). */
export function demote(doc, key) {
  const k = parseKey(key);
  const s = slideById(doc, k.slideId);
  if (!s) return null;
  if (k.kind === 'body') {
    const e = elById(s, k.elId);
    const p = e?.text.paragraphs[k.pi];
    if (!p) return null;
    p.level = Math.min(8, (p.level || 0) + 1);
    if (!p.bullet && !e.text.paragraphs.some((x) => x.bullet === null && x !== p)) p.bullet = { type: 'char', char: '•' };
    return { key, caret: 'keep' };
  }
  const i = slideIndex(doc, s.id);
  if (i <= 0) return null;
  const prev = doc.slides[i - 1];
  const target = ensureBody(doc, prev);
  const at = target.text.paragraphs.length;
  target.text.paragraphs.push(makePara(target, 0, titleRuns(s)));
  for (const b of bodyElements(s)) {
    if (b === titleOf(s)) continue;
    for (const p of b.text.paragraphs) {
      if (!runsText(p.runs).trim() && b.text.paragraphs.length === 1) continue;
      target.text.paragraphs.push({ ...deepClone(p), level: Math.min(8, (p.level || 0) + 1) });
    }
  }
  // other objects (pictures, charts, free text boxes) go with the text, notes are joined
  const keep = s.elements.filter((e) => e !== titleOf(s) && !isBodyPh(e) && !e.placeholder);
  prev.elements.push(...keep);
  const nb = notesBodyOf(s), pb = notesBodyOf(prev);
  if (s.notes?.trim()) setNotesBody(prev, { ...pb, paragraphs: [...(prev.notes?.trim() ? pb.paragraphs : []), ...nb.paragraphs] });
  doc.slides.splice(i, 1);
  for (const sec of doc.sections || []) if (sec.start === s.id) sec.start = doc.slides[i]?.id || prev.id;
  return { key: `p:${prev.id}:${target.id}:${at}`, caret: 'keep' };
}

/** Shift+Tab: a bullet goes one level up; a top-level bullet becomes the title of a new slide. */
export function promote(doc, key) {
  const k = parseKey(key);
  if (k.kind === 'title') return null;
  const s = slideById(doc, k.slideId);
  const e = elById(s, k.elId);
  const p = e?.text.paragraphs[k.pi];
  if (!p) return null;
  if ((p.level || 0) > 0) { p.level -= 1; return { key, caret: 'keep' }; }
  // split the slide: this paragraph is the new title, everything after it moves along
  const ns = newSlideAfter(doc, s);
  setTitleRuns(doc, ns, p.runs.map((r) => deepClone(r)));
  const moved = [];
  const bodies = bodyElements(s).filter((b) => b !== titleOf(s));
  const from = bodies.indexOf(e);
  moved.push(...e.text.paragraphs.splice(k.pi + 1));
  e.text.paragraphs.splice(k.pi, 1);
  for (const b of bodies.slice(from + 1)) moved.push(...b.text.paragraphs.splice(0));
  if (!e.text.paragraphs.length) e.text.paragraphs.push(makePara(e, 0, []));
  for (const b of bodies.slice(from + 1)) if (!b.text.paragraphs.length) b.text.paragraphs.push(makePara(b, 0, []));
  if (moved.length) {
    const nb = ensureBody(doc, ns);
    nb.text.paragraphs = moved.map((x) => deepClone(x));
  }
  return { key: `t:${ns.id}`, caret: 'keep' };
}

/** Alt+Shift+Up / Down. */
export function moveRow(doc, key, dir) {
  const k = parseKey(key);
  const s = slideById(doc, k.slideId);
  if (!s) return null;
  if (k.kind === 'title') {
    const i = slideIndex(doc, s.id), j = i + dir;
    if (j < 0 || j >= doc.slides.length) return null;
    [doc.slides[i], doc.slides[j]] = [doc.slides[j], doc.slides[i]];
    return { key, caret: 'keep' };
  }
  const rows = outlineRows(doc);
  const ri = rows.findIndex((r) => r.key === key);
  const e = elById(s, k.elId);
  const p = e.text.paragraphs[k.pi];
  if (dir < 0) {
    if (k.pi > 0) { [e.text.paragraphs[k.pi - 1], e.text.paragraphs[k.pi]] = [e.text.paragraphs[k.pi], e.text.paragraphs[k.pi - 1]]; return { key: `p:${s.id}:${e.id}:${k.pi - 1}`, caret: 'keep' }; }
    // to the end of the previous body element / slide
    let prev = null;
    for (let i = ri - 1; i >= 0; i--) if (rows[i].kind === 'body') { prev = rows[i]; break; } else if (rows[i].slideId !== s.id) { prev = rows[i]; break; }
    if (!prev) return null;
    const ps = slideById(doc, prev.slideId);
    const target = prev.kind === 'body' ? elById(ps, prev.elId) : ensureBody(doc, ps);
    e.text.paragraphs.splice(k.pi, 1);
    if (!e.text.paragraphs.length) e.text.paragraphs.push(makePara(e, 0, []));
    target.text.paragraphs.push(p);
    return { key: `p:${ps.id}:${target.id}:${target.text.paragraphs.length - 1}`, caret: 'keep' };
  }
  if (k.pi < e.text.paragraphs.length - 1) { [e.text.paragraphs[k.pi + 1], e.text.paragraphs[k.pi]] = [e.text.paragraphs[k.pi], e.text.paragraphs[k.pi + 1]]; return { key: `p:${s.id}:${e.id}:${k.pi + 1}`, caret: 'keep' }; }
  // to the start of the next body element / slide
  const next = rows.slice(ri + 1).find((r) => r.kind === 'body' || r.slideId !== s.id);
  if (!next) return null;
  const ns = slideById(doc, next.slideId);
  const target = next.kind === 'body' ? elById(ns, next.elId) : ensureBody(doc, ns);
  e.text.paragraphs.splice(k.pi, 1);
  if (!e.text.paragraphs.length) e.text.paragraphs.push(makePara(e, 0, []));
  target.text.paragraphs.unshift(p);
  return { key: `p:${ns.id}:${target.id}:0`, caret: 'keep' };
}

/** Backspace at the start of a row: join it to the row above. */
export function mergeWithPrevious(doc, key) {
  const rows = outlineRows(doc);
  const ri = rows.findIndex((r) => r.key === key);
  if (ri <= 0) return null;
  const row = rows[ri], prev = rows[ri - 1];
  const s = slideById(doc, row.slideId);
  if (row.kind === 'title') {
    // an empty slide (title and bullets empty, no objects) is deleted; else the title joins the slide above
    const empty = !runsText(titleRuns(s)).trim() && bodyElements(s).every((b) => b === titleOf(s) || !b.text.paragraphs.some((p) => runsText(p.runs).trim())) && !s.elements.some((e) => !e.placeholder);
    if (empty) {
      const i = slideIndex(doc, s.id);
      doc.slides.splice(i, 1);
      for (const sec of doc.sections || []) if (sec.start === s.id) sec.start = doc.slides[i]?.id || doc.slides[i - 1]?.id;
      return { key: prev.key, caret: 'end' };
    }
    return demote(doc, key);
  }
  const e = elById(s, row.elId);
  const p = e.text.paragraphs[row.pi];
  const ps = slideById(doc, prev.slideId);
  if (prev.kind === 'title') {
    const tr = titleRuns(ps);
    const len = runsText(tr).length;
    setTitleRuns(doc, ps, [...tr, ...p.runs.filter((r) => r.text)]);
    e.text.paragraphs.splice(row.pi, 1);
    if (!e.text.paragraphs.length) e.text.paragraphs.push(makePara(e, 0, []));
    return { key: prev.key, caret: len };
  }
  const pe = elById(ps, prev.elId);
  const pp = pe.text.paragraphs[prev.pi];
  const len = runsText(pp.runs).length;
  pp.runs = [...pp.runs.filter((r) => r.text), ...p.runs.filter((r) => r.text)];
  if (!pp.runs.length) pp.runs = [{ text: '' }];
  e.text.paragraphs.splice(row.pi, 1);
  if (!e.text.paragraphs.length) e.text.paragraphs.push(makePara(e, 0, []));
  return { key: prev.key, caret: len };
}

/** Paste of outline text after the caret's row. items: [{ level: -1 (title) | 0..8, text }]. */
export function insertOutline(doc, key, items) {
  const k = parseKey(key);
  let s = slideById(doc, k.slideId);
  if (!s || !items.length) return null;
  let body = k.kind === 'body' ? elById(s, k.elId) : null;
  let at = k.kind === 'body' ? k.pi + 1 : 0;
  const base = k.kind === 'body' ? (body.text.paragraphs[k.pi]?.level || 0) : 0;
  let last = key;
  const minLv = Math.min(...items.map((x) => x.level));
  for (const it of items) {
    if (it.level < 0 || (k.kind === 'title' && it.level === minLv && it !== items[0] && minLv < 0)) {
      s = newSlideAfter(doc, s);
      setTitleRuns(doc, s, [{ text: it.text }]);
      body = null; at = 0;
      last = `t:${s.id}`;
      continue;
    }
    if (!body) { body = ensureBody(doc, s); if (body.text.paragraphs.length === 1 && !runsText(body.text.paragraphs[0].runs)) body.text.paragraphs = []; at = body.text.paragraphs.length; }
    const lv = Math.min(8, Math.max(0, (k.kind === 'body' ? base : 0) + it.level - Math.max(0, minLv)));
    body.text.paragraphs.splice(at, 0, makePara(body, lv, [{ text: it.text }]));
    last = `p:${s.id}:${body.id}:${at}`;
    at++;
  }
  return { key: last, caret: 'end' };
}

/** Lines of pasted text → outline items (indent by tabs / 2–4 spaces / bullets; '#' = title). */
export function parseOutlineText(text, { titles = true } = {}) {
  const items = [];
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    if (!raw.trim()) continue;
    const ind = /^[\t ]*/.exec(raw)[0].replace(/\t/g, '    ').length;
    let t = raw.trim();
    const h = /^#{1,3}\s+(.*)$/.exec(t);
    const b = /^([-*•–▪◦]|\d+[.)])\s+(.*)$/.exec(t);
    if (h) { items.push({ level: -1, text: h[1] }); continue; }
    if (b) t = b[2];
    const lv = Math.floor(ind / 2);
    items.push({ level: titles && !b && ind === 0 ? -1 : lv, text: t });
  }
  // an outline with no title lines at all: everything is bullets
  if (!items.some((x) => x.level < 0)) return items;
  return items.map((x) => (x.level < 0 ? x : { ...x, level: x.level }));
}

/** Drag a paragraph row before / after another row. */
export function moveParagraphTo(doc, srcKey, dstKey, after = false) {
  const a = parseKey(srcKey), b = parseKey(dstKey);
  if (a.kind !== 'body' || srcKey === dstKey) return null;
  const sa = slideById(doc, a.slideId), ea = elById(sa, a.elId);
  const [p] = ea.text.paragraphs.splice(a.pi, 1);
  if (!p) return null;
  const sb = slideById(doc, b.slideId);
  let eb, at;
  if (b.kind === 'title') { eb = ensureBody(doc, sb); at = after ? 0 : 0; }
  else { eb = elById(sb, b.elId); at = b.pi + (after ? 1 : 0); if (eb === ea && a.pi < at) at--; }
  eb.text.paragraphs.splice(Math.max(0, at), 0, p);
  if (!ea.text.paragraphs.length) ea.text.paragraphs.push(makePara(ea, 0, []));
  return { key: `p:${sb.id}:${eb.id}:${Math.max(0, at)}`, caret: 'end' };
}
export function moveSlideBefore(doc, slideId, beforeId) {
  const i = slideIndex(doc, slideId);
  if (i < 0 || slideId === beforeId) return null;
  const [s] = doc.slides.splice(i, 1);
  const j = beforeId ? slideIndex(doc, beforeId) : doc.slides.length;
  doc.slides.splice(j < 0 ? doc.slides.length : j, 0, s);
  return { key: `t:${s.id}`, caret: 'end' };
}

export { firstBodyKey, runsText };
