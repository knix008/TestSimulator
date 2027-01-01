// Another version of a slide, object by object: what differs in each shape (its text, place, look, content,
// effects) and in the slide itself, and taking only the chosen parts over.
import { newId } from './slideeditor.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const PLACE = ['x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV'];
const PARTS = {
  text: ['text'], place: PLACE,
  look: ['fill', 'line', 'shadow', 'effects', 'shape', 'adj', 'custom', 'opacity', 'bright', 'contrast', 'crop', 'arrow'],
  effects: ['anim'],
};
const SLIDE_PARTS = { background: ['background', 'hideMaster'], transition: ['transition'], notes: ['notes'], hidden: ['hidden'] };
const known = new Set([...Object.values(PARTS).flat(), 'id', 'name', 'type', 'placeholder', 'conn']);
/** A part's fields; `content`: all that has no part of its own (the picture, the table, the chart, a link …). */
const fieldsOf = (part, a, b) => PARTS[part] ?? [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter((k) => !known.has(k));
const say = (v) => JSON.stringify(v, (k, x) => (k === 'id' ? undefined : typeof x === 'number' ? Math.round(x * 10) / 10 : x === null || x === false ? undefined : x)) ?? '';
const differ = (a, b, keys) => keys.some((k) => say(a?.[k] ?? null) !== say(b?.[k] ?? null));
const words = (el) => (el.text?.paragraphs ?? []).flatMap((p) => (p.runs ?? []).map((r) => r.text ?? '')).join(' ').trim();

/** The elements that belong together: Map(index in a → index in b). */
function pairs(a, b) {
  const out = new Map(); const free = new Set(b.keys());
  const take = (test) => a.forEach((x, i) => { if (!out.has(i)) for (const j of free) if (x.type === b[j].type && test(x, b[j], i, j)) { out.set(i, j); free.delete(j); return; } });
  take((x, y) => say({ ...x, name: '' }) === say({ ...y, name: '' }));
  take((x, y) => x.placeholder && x.placeholder === y.placeholder && (x.name ?? '') === (y.name ?? ''));
  take((x, y) => x.name && x.name === y.name);
  take((x, y) => words(x) && words(x) === words(y));
  take((x, y) => !differ(x, y, PLACE));
  return { out, free };
}

/** [{ key, part, kind: "part" | "added" | "removed" | "slide", mine, theirs, el }] for one slide of both versions. */
export function partChanges(mine, theirs) {
  const list = []; const [a, b] = [mine.elements ?? [], theirs.elements ?? []]; const { out, free } = pairs(a, b);
  for (const part of Object.keys(SLIDE_PARTS)) if (differ(mine, theirs, SLIDE_PARTS[part])) list.push({ key: `slide:${part}`, kind: 'slide', part, mine: null, theirs: null });
  a.forEach((x, i) => {
    const j = out.get(i);
    if (j === undefined) { list.push({ key: `${i}:removed`, kind: 'removed', part: 'removed', mine: i, theirs: null, el: x }); return; }
    for (const part of [...Object.keys(PARTS), 'content']) if (differ(x, b[j], fieldsOf(part, x, b[j]))) list.push({ key: `${i}:${part}`, kind: 'part', part, mine: i, theirs: j, el: x });
  });
  for (const j of free) list.push({ key: `+${j}:added`, kind: 'added', part: 'added', mine: null, theirs: j, el: b[j] });
  return list;
}

/** Takes the chosen changes (from partChanges) into `slide`; `other`: the slide they come from. */
export function takeParts(slide, other, list) {
  const put = (to, from, keys) => { for (const k of keys) { if (from[k] === undefined) delete to[k]; else to[k] = clone(from[k]); } };
  const mine = [...slide.elements]; const gone = new Set(); const extra = [];
  for (const c of list) {
    if (c.kind === 'slide') put(slide, other, SLIDE_PARTS[c.part]);
    else if (c.kind === 'removed') gone.add(mine[c.mine]);
    else if (c.kind === 'added') extra.push([c.theirs, { ...clone(other.elements[c.theirs]), id: newId() }]);
    else put(mine[c.mine], other.elements[c.theirs], fieldsOf(c.part, mine[c.mine], other.elements[c.theirs]));
  }
  slide.elements = mine.filter((x) => !gone.has(x));
  for (const [at, el] of extra) slide.elements.splice(Math.min(at, slide.elements.length), 0, el);
  return slide;
}
