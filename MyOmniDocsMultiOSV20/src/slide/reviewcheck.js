// What a review finds in a presentation, as data: things that make slides hard to read for some people, what is
// hidden in the file, and how another version of it differs, slide by slide.
import { plainText, slideTitle } from './render.js';

export const PROPS = ['title', 'author', 'subject', 'keywords', 'comments', 'category', 'status', 'company', 'manager'];

const walk = (list, fn) => { for (const el of list ?? []) { fn(el); walk(el.children, fn); } };

// ───────────────────────── accessibility

const lum = (color) => { const n = parseInt(String(color).slice(1), 16); const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
/** How far two colours stand apart (1 to 21). */
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c ?? '');
/** The colour of a fill of one solid colour, else null. */
export const solidOf = (fill) => (fill?.type === 'solid' && (fill.alpha ?? 1) > 0.9 && isHex(fill.color) ? fill.color : null);
const runsOf = (body) => (body?.paragraphs ?? []).flatMap((p) => p.runs ?? []).filter((r) => r.text?.trim());
/** The colour of text without one of its own. */
export const inkOf = (pres) => (pres.theme?.dark ? pres.theme.colors.lt1 : pres.theme?.colors?.dk1) ?? '#000000';

/** [{ slide, id, kind, level, text }]: level "error" | "warning" | "tip". */
export function accessIssues(pres) {
  const out = []; const titles = new Set();
  pres.slides.forEach((s, i) => {
    if (s.hidden) return;
    const add = (kind, level, el = null, text = '') => out.push({ slide: i, id: el?.id ?? null, kind, level, text: text || el?.name || '' });
    const title = slideTitle(s).trim();
    if (!s.elements.some((x) => x.placeholder === 'title' && plainText(x.text))) add('noTitle', 'error');
    else if (titles.has(title)) add('sameTitle', 'tip', null, title);
    else titles.add(title);
    const ground = s.background ?? pres.theme?.background;
    const paper = ground ? solidOf(ground) : '#ffffff';
    for (const el of s.elements) {
      if (el.decorative || el.invisible) continue;
      if (['image', 'chart', 'diagram', 'group', 'ink', 'object', 'media'].includes(el.type) && !el.alt?.trim()) add('noAlt', 'error', el);
      if (el.type === 'media' && !['audio', 'online'].includes(el.media?.kind) && !el.media?.captions?.length) add('noCaptions', 'error', el);
      if (el.type === 'table') {
        if (!el.table?.firstRow) add('noHeader', 'error', el);
        if (el.table?.rows?.some((r) => r.some((c) => (c.gridSpan ?? 1) > 1 || (c.rowSpan ?? 1) > 1))) add('merged', 'warning', el);
      }
      const back = solidOf(el.fill) ?? (!el.fill || el.fill.type === 'none' ? paper : null);
      const runs = runsOf(el.text);
      const large = (r) => (r.size ?? 18) >= 24 || (r.bold && (r.size ?? 18) >= 18);
      const weak = back && runs.find((r) => contrast(isHex(r.color) ? r.color : inkOf(pres), back) < (large(r) ? 3 : 4.5));
      if (weak) add('contrast', 'warning', el, weak.text.trim().slice(0, 40));
      const small = runs.find((r) => r.size && r.size < 10);
      if (small) add('small', 'tip', el, small.text.trim().slice(0, 40));
    }
    // Things are read in their order on the slide: the title should come before other text.
    const at = s.elements.findIndex((x) => x.placeholder === 'title');
    if (at > 0 && s.elements.slice(0, at).some((x) => x.text && plainText(x.text))) add('order', 'tip', s.elements[at]);
  });
  return out;
}

// ───────────────────────── hidden things

const offSlide = (pres, el) => el.x + el.w < 0 || el.y + el.h < 0 || el.x > pres.width || el.y > pres.height;
const visible = (list) => list.filter((x) => !x.invisible).map((x) => { if (x.children) x.children = visible(x.children); return x; });

/** What a reader of the file would not expect in it: [{ id, count, remove(pres) }]. */
export function hiddenThings(pres) {
  const used = new Set(pres.slides.map((s) => s.layout));
  const sum = (fn) => pres.slides.reduce((n, s) => n + fn(s), 0);
  const unused = (l) => !used.has(l.id);
  return [
    ['comments', sum((s) => s.comments?.length ?? 0), (p) => { for (const s of p.slides) s.comments = []; }],
    ['notes', sum((s) => (s.notes?.trim() ? 1 : 0)), (p) => { for (const s of p.slides) s.notes = ''; }],
    ['hiddenSlides', sum((s) => (s.hidden ? 1 : 0)), (p) => { if (p.slides.some((s) => !s.hidden)) p.slides = p.slides.filter((s) => !s.hidden); }],
    ['offSlide', sum((s) => s.elements.filter((x) => offSlide(pres, x)).length), (p) => { for (const s of p.slides) s.elements = s.elements.filter((x) => !offSlide(p, x)); }],
    ['invisible', sum((s) => { let n = 0; walk(s.elements, (x) => { if (x.invisible) n += 1; }); return n; }), (p) => { for (const s of p.slides) s.elements = visible(s.elements); }],
    ['props', PROPS.filter((k) => pres.meta?.[k]).length + (pres.meta?.custom?.length ?? 0), (p) => { p.meta = { title: '', author: '', subject: '', created: p.meta?.created ?? '', modified: p.meta?.modified ?? '' }; }],
    ['ink', sum((s) => s.elements.filter((x) => x.type === 'ink').length), (p) => { for (const s of p.slides) s.elements = s.elements.filter((x) => x.type !== 'ink'); }],
    ['layouts', (pres.layouts ?? []).filter(unused).length, (p) => { p.layouts = p.layouts.filter((l) => !unused(l)); }],
  ].map(([id, count, remove]) => ({ id, count, remove }));
}

// ───────────────────────── another version of the same presentation

/** A slide's content without what differs by itself (ids, comments), to compare. */
const bare = (v) => JSON.stringify(v, (k, x) => (['id', 'layout', 'comments', 'name'].includes(k) ? undefined : typeof x === 'number' ? Math.round(x) : x));

/** Which slides go together and differ: [{ kind: "changed" | "added" | "removed", mine, theirs }] (indexes). */
export function slideChanges(mine, other) {
  const out = []; const free = new Set(other.slides.keys()); const pairs = new Map();
  const a = mine.slides.map(bare); const b = other.slides.map(bare);
  const take = (test) => mine.slides.forEach((s, i) => { if (pairs.has(i)) return; for (const j of free) if (test(s, i, other.slides[j], j)) { pairs.set(i, j); free.delete(j); return; } });
  take((_s, i, _o, j) => a[i] === b[j]);
  take((s, _i, o) => Boolean(slideTitle(s).trim()) && slideTitle(s).trim() === slideTitle(o).trim());
  take((_s, i, _o, j) => i === j);
  mine.slides.forEach((_s, i) => { const j = pairs.get(i); if (j === undefined) out.push({ kind: 'removed', mine: i, theirs: null }); else if (a[i] !== b[j]) out.push({ kind: 'changed', mine: i, theirs: j }); });
  for (const j of free) out.push({ kind: 'added', mine: null, theirs: j });
  return out;
}
