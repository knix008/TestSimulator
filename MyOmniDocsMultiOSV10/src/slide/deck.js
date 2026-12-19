// Masters and layouts as the page edits them: what is being edited in the master view, the layouts one can
// choose from, and how a change there reaches the slides. A slide keeps its own copy of every place and
// format, so what still equals the old master or layout follows the new one; what was changed on the slide stays.
import { layoutOf, masterOf } from './look.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const LAYOUTS = ['title', 'titleContent', 'section', 'twoContent', 'comparison', 'titleOnly', 'blank', 'contentCaption', 'pictureCaption'];
export const FOOTERS = ['date', 'footer', 'slideNumber'];

/** The layouts of a presentation: [{ id, base, name (null: a built-in one, named by the page), master }]. */
export const layoutChoices = (pres) => (pres?.layouts?.length ? pres.layouts.map((l) => ({ id: l.id, base: LAYOUTS.includes(l.base) ? l.base : 'titleContent', name: l.name || null, master: l.master ?? '' })) : LAYOUTS.map((id) => ({ id, base: id, name: null, master: '' })));

/** What the master view edits, as a slide: `at` = { kind: 'master' | 'layout', id }. */
export function masterTarget(pres, at) {
  const def = at?.kind === 'layout' ? (pres.layouts ?? []).find((l) => l.id === at.id) : null;
  if (def) {
    return {
      id: `layout-${def.id}`, layout: def.id, ofLayout: def, comments: [], notes: '',
      get elements() { return def.elements; }, set elements(v) { def.elements = v; },
      get background() { return def.background; }, set background(v) { if (v) def.background = v; else delete def.background; },
      get hideMaster() { return Boolean(def.hideMaster); }, set hideMaster(v) { if (v) def.hideMaster = true; else delete def.hideMaster; },
    };
  }
  const other = at?.id ? (pres.masters ?? []).find((m) => m.id === at.id) : null;
  if (!other && !pres.master) pres.master = { elements: [] };
  const m = other ?? pres.master;
  m.elements ??= [];
  const theme = () => (other?.theme ?? pres.theme);
  return {
    id: `master-${other?.id ?? ''}`, layout: 'blank', ofMaster: m, theme: theme(), hideMaster: true, comments: [], notes: '',
    get elements() { return m.elements; }, set elements(v) { m.elements = v; },
    get background() { return theme()?.background; }, set background(v) { if (v) theme().background = v; else delete theme().background; },
  };
}

// ───────────────────────── changes that reach the slides

const RUN = ['size', 'bold', 'italic', 'underline', 'underlineKind', 'strike', 'color', 'colorScheme', 'font', 'caps', 'smallCaps', 'spacing', 'effect'];
const PARA = ['align', 'lineSpacing', 'lineExact', 'spaceBefore', 'spaceAfter', 'marginLeft', 'indent', 'bullet'];
const BODY = ['vAlign', 'insets', 'columns', 'columnGap', 'vertical', 'turn', 'autofit'];
const LOOK = ['fill', 'line', 'shadow', 'shape'];

/** The text style of each level of a placeholder: Map(level → { p, r }); `under` fills in levels it lacks. */
export function levelsOf(el, under = null) {
  const out = under ? new Map(levelsOf(under)) : new Map();
  for (const p of [...(el?.text?.paragraphs ?? [])].reverse()) out.set(p.level ?? 0, { p, r: (p.runs ?? []).find((r) => r.text) ?? p.runs?.[0] ?? {} });
  return out;
}
const follow = (target, keys, was, now) => {
  let n = 0;
  for (const k of keys) {
    if (same(was?.[k], now?.[k]) || !same(target[k], was?.[k])) continue;
    if (now?.[k] === undefined || now[k] === null) delete target[k]; else target[k] = clone(now[k]);
    n += 1;
  }
  return n;
};
/** `target` follows what changed from `was` to `now` where it still was the same. */
function followPlaceholder(target, was, now, wasLevels, nowLevels) {
  const box = ['x', 'y', 'w', 'h'];
  if (box.some((k) => Math.abs((was[k] ?? 0) - (now[k] ?? 0)) > 0.01) && box.every((k) => Math.abs((target[k] ?? 0) - (was[k] ?? 0)) < 0.6)) for (const k of box) target[k] = now[k];
  follow(target, LOOK, was, now);
  if (!target.text) return;
  follow(target.text, BODY, was.text, now.text);
  for (const p of target.text.paragraphs ?? []) {
    const [a, b] = [wasLevels.get(p.level ?? 0), nowLevels.get(p.level ?? 0)];
    if (!a || !b) continue;
    follow(p, PARA, a.p, b.p);
    for (const r of p.runs ?? []) follow(r, RUN, a.r, b.r);
  }
}
/** Placeholders by kind and place in order: Map('body/2' → element). */
const places = (list) => {
  const n = {}; const out = new Map();
  for (const el of list ?? []) if (el.placeholder) { n[el.placeholder] = (n[el.placeholder] ?? 0) + 1; out.set(`${el.placeholder}/${n[el.placeholder]}`, el); }
  return out;
};
const masterKind = (kind) => (kind === 'subtitle' || kind === 'picture' ? 'body' : kind);
const find = (list, kind) => (list ?? []).find((e) => e.placeholder === kind);

/** After a change in the master view: `before` is the presentation as it was. Layouts follow their master, slides their layout. */
export function propagate(before, pres) {
  const mastersOf = (p) => new Map([['', p.master], ...(p.masters ?? []).map((m) => [m.id, m])]);
  const [was, now] = [mastersOf(before), mastersOf(pres)];
  for (const def of pres.layouts ?? []) {
    const [a, b] = [was.get(def.master ?? ''), now.get(def.master ?? '')];
    if (!a || !b || same(a.elements, b.elements)) continue;
    for (const el of def.elements) {
      if (!el.placeholder) continue;
      const kind = masterKind(el.placeholder);
      const [from, to] = [find(a.elements, kind), find(b.elements, kind)];
      if (from && to && !same(from, to)) followPlaceholder(el, from, to, levelsOf(from), levelsOf(to));
    }
  }
  for (const slide of pres.slides) {
    const [l0, l1] = [layoutOf(before, slide), layoutOf(pres, slide)];
    if (!l0 || !l1) continue;
    const [m0, m1] = [masterOf(before, l0) ?? before.master, masterOf(pres, l1) ?? pres.master];
    const [p0, p1] = [places(l0.elements), places(l1.elements)];
    for (const [key, el] of places(slide.elements)) {
      const [from, to] = [p0.get(key), p1.get(key)];
      if (!from || !to) continue;
      const kind = masterKind(el.placeholder);
      followPlaceholder(el, from, to, levelsOf(from, find(m0?.elements, kind)), levelsOf(to, find(m1?.elements, kind)));
    }
  }
}

/** The style the slide's layout gives a paragraph at `level` of this placeholder: { p, r } or null. */
export function levelStyle(pres, slide, el, level) {
  if (!el?.placeholder) return null;
  const def = layoutOf(pres, slide);
  const master = masterOf(pres, def) ?? pres.master;
  const kind = masterKind(el.placeholder);
  return levelsOf(places(def?.elements).get([...places(slide.elements)].find(([, x]) => x === el)?.[0]), find(master?.elements, kind)).get(level) ?? null;
}
/** A paragraph moved to another level takes that level's style where it had the old level's. */
export function restyleLevel(pres, slide, el, p, from) {
  const [a, b] = [levelStyle(pres, slide, el, from), levelStyle(pres, slide, el, p.level ?? 0)];
  if (!a || !b) return;
  follow(p, PARA, a.p, b.p);
  for (const r of p.runs ?? []) follow(r, RUN, a.r, b.r);
}
