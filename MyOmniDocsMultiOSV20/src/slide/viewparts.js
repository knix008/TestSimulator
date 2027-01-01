// Views and several slides at once, for the editor: which slides are picked, slides on the clipboard, the
// notes page, the outline's keys, snapping and the ruler. (The sorter and the outline are drawn in slideeditor.js.)
import { behind } from './look.js';
import { plainText, slideHtml, textHtml } from './render.js';
import { escapeHtml } from '../ui/dom.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

// ───────────────────────── choices that stay (the grid, snapping, the ruler)

const STORE = 'myomnidocs.slideView';
const DEFAULTS = { spacing: 72 / 2.54 / 2, snapGrid: true, snapObjects: true, smart: true, ruler: false, tone: 'color' };
export const viewPrefs = (() => {
  let kept = {};
  try { kept = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '{}') ?? {}; } catch { /* none kept */ }
  return { ...DEFAULTS, ...kept };
})();
export function setViewPrefs(patch) {
  Object.assign(viewPrefs, patch);
  if (!(viewPrefs.spacing >= 2)) viewPrefs.spacing = DEFAULTS.spacing;
  try { globalThis.localStorage?.setItem(STORE, JSON.stringify(viewPrefs)); } catch { /* for this run only */ }
}

// ───────────────────────── several slides

/** The slides commands act on: the picked ones, else the one shown. */
export function pickedSlides(e) {
  const n = e.pres.slides.length;
  const list = [...new Set(e.picks ?? [])].filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
  return list.includes(e.index) ? list : [e.index];
}
/** A click on a slide in a list: `add` (Ctrl) puts it in or out, `range` (Shift) takes all from the last one. */
export function pickSlide(e, i, { add = false, range = false } = {}) {
  const now = pickedSlides(e);
  let list = [i];
  let at = i;
  if (range) { const from = e.pickFrom ?? e.index; list = Array.from({ length: Math.abs(i - from) + 1 }, (_, k) => Math.min(i, from) + k); }
  else if (add) { list = now.includes(i) ? now.filter((x) => x !== i) : [...now, i]; if (!list.length) list = [i]; if (!list.includes(i)) at = list[list.length - 1]; }
  if (!range) e.pickFrom = at;
  return { list, at };
}
/** Moves slides before position `to` (counted in the list as it is): the new list and where the first one went. */
export function movedSlides(slides, list, to) {
  const set = new Set(list);
  const rest = []; let at = 0;
  slides.forEach((s, i) => { if (i === to) at = rest.length; if (!set.has(i)) rest.push(s); });
  if (to >= slides.length) at = rest.length;
  return { slides: [...rest.slice(0, at), ...list.map((i) => slides[i]), ...rest.slice(at)], at };
}

const MARK = 'myomnidocs-slides';
let last = '';
/** Slides for the clipboard, each with what draws behind it (for a presentation with another look). */
export function slidesOut(e, list) {
  e.deckId ??= Math.random().toString(36).slice(2);
  const items = list.map((i) => { const s = e.pres.slides[i]; const b = behind(e.pres, s); return { slide: s, look: { background: b.background ?? null, elements: b.elements } }; });
  last = JSON.stringify({ deck: e.deckId, width: e.pres.width, height: e.pres.height, items });
  return `<!--${MARK}:${encodeURIComponent(last)}-->`;
}
/** The slides copied last in this window. */
export const lastSlides = () => (last ? JSON.parse(last) : null);
export function slidesIn(html) {
  const m = new RegExp(`<!--${MARK}:([^>]*)-->`).exec(html ?? '');
  try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch { return null; }
}
/** Copies to put in `e`: from another presentation they keep their look. */
export function slidesFor(e, data, keepLook, { fresh, id }) {
  return data.items.map(({ slide, look }) => {
    const s = clone(slide);
    s.id = id('s');
    if (data.deck !== e.deckId && keepLook) {
      if (look.background) s.background = clone(look.background);
      s.elements = [...clone(look.elements), ...s.elements];
      s.hideMaster = true;
    }
    if (data.deck !== e.deckId && !(e.pres.layouts ?? []).some((l) => l.id === s.layout) && e.pres.layouts?.length) s.layout = e.pres.layouts.find((l) => l.base === 'blank')?.id ?? s.layout;
    s.elements = fresh(s.elements);
    return s;
  });
}

// ───────────────────────── notes page

/** Notes as a text body: the formatted one while it says the same as the plain text. */
export function notesBody(slide) {
  const b = slide?.notesBody;
  if (b && plainText(b) === String(slide.notes ?? '').trim()) return b;
  return { vAlign: 'top', wrap: true, paragraphs: String(slide?.notes ?? '').split('\n').map((line) => ({ runs: [{ text: line, size: 12 }] })) };
}
export const NOTES_ID = '#notes';
/** The notes as an element the editor can type into and format. */
export const notesElement = (slide) => ({
  id: NOTES_ID, type: 'text', x: 0, y: 0, w: 0, h: 0,
  get text() { return notesBody(slide); },
  set text(v) { slide.notesBody = v; slide.notes = plainText(v); },
});

/** A notes page: paper (points), the slide's box and the notes' box. */
export function notesPage(pres) {
  const m = pres.notesMaster ?? {};
  const w = m.landscape ? 841.89 : 595.28; const h = m.landscape ? 595.28 : 841.89;
  const ratio = pres.width / pres.height;
  const area = m.landscape ? { w: w * 0.62, h: h * 0.5 } : { w: w * 0.78, h: h * 0.4 };
  const sw = Math.min(area.w, area.h * ratio); const sh = sw / ratio;
  const top = h * 0.07;
  return { w, h, slide: { x: (w - sw) / 2, y: top, w: sw, h: sh }, notes: { x: w * 0.1, y: top + sh + 18, w: w * 0.8, h: h - (top + sh + 18) - h * 0.08 }, master: m };
}

const bar = (cls, x, textValue, k) => (textValue ? `<div class="np-line ${cls}" style="font-size:${9 * k}px">${escapeHtml(textValue)}</div>` : '');
/** The header, footer, date and number of a notes or handout page. */
export function pageLines(m, number, k, { date }) {
  return `${bar('tl', 0, m.header, k)}${bar('tr', 0, m.date ? m.dateText || date : '', k)}${bar('bl', 0, m.footer, k)}${bar('br', 0, m.number === false ? '' : number, k)}`;
}
/** A notes page as HTML, `k` px a point. `body`: the notes shown (default: the slide's). */
export function notesPageHtml(pres, slide, number, k, { date = '', body = notesBody(slide), edit = false, background = '#ffffff', picture = true } = {}) {
  const p = notesPage(pres);
  const box = (b) => `left:${b.x * k}px;top:${b.y * k}px;width:${b.w * k}px;height:${b.h * k}px`;
  const notes = picture ? p.notes : { ...p.notes, y: p.h * 0.07, h: p.h * 0.85 };
  return `<div class="np-page" style="width:${p.w * k}px;height:${p.h * k}px;background:${background}">${pageLines({ number: true, ...p.master }, number, k, { date })}${picture ? `<div class="np-slide" style="${box(p.slide)}">${slideHtml(pres, slide, p.slide.w * k, { number })}</div>` : ''}<div class="np-notes sp-slide" style="${box(notes)}"><div class="np-text" ${edit ? 'data-notes-text' : ''} style="font-size:${12 * k}px">${textHtml(body, k, null, { edit })}</div></div></div>`;
}

// ───────────────────────── outline keys

/** What a key does in the outline: the new { title, lines } of this slide and, if it splits or joins, of others.
 *  `at`: the line of the body the caret is in (-1: the title). Null: nothing special. */
export function outlineKey(slides, i, at, caret, key, shift) {
  const s = clone(slides[i]);
  if (key === 'Enter' && at < 0) return { change: 'add', after: { title: s.title.slice(caret), lines: s.lines }, here: { title: s.title.slice(0, caret), lines: [] } };
  if (key === 'Tab' && at < 0 && !shift && i > 0) {
    // A title becomes a line of the slide before it.
    const before = clone(slides[i - 1]);
    return { change: 'join', here: { title: before.title, lines: [...before.lines, s.title, ...s.lines.map((l) => (l.startsWith('\t\t\t\t') ? l : `\t${l}`))] } };
  }
  if (key === 'Tab' && at >= 0 && shift && !s.lines[at].startsWith('\t')) return { change: 'add', here: { title: s.title, lines: s.lines.slice(0, at) }, after: { title: s.lines[at], lines: s.lines.slice(at + 1).map((l) => l.replace(/^\t/, '')) } };
  return null;
}

// ───────────────────────── the ruler

/** Ruler ticks (cm) along `len` px; the slide begins at `from` px and is `size` points long at `k` px a point. */
export function rulerSvg(dir, len, from, size, k, marks = []) {
  const cm = (72 / 2.54) * k;
  const step = cm > 60 ? 0.25 : cm > 26 ? 0.5 : 1;
  const label = cm > 22 ? 1 : cm > 11 ? 2 : 5;
  const out = [];
  const line = (p, a) => (dir === 'h' ? `M${p.toFixed(1)} 18V${18 - a}` : `M18 ${p.toFixed(1)}H${18 - a}`);
  let d = '';
  for (let v = 0; v <= size / (72 / 2.54) + 1e-6; v += step) {
    const p = from + v * cm;
    if (p < 0 || p > len) continue;
    const whole = Math.abs(v - Math.round(v)) < 1e-6;
    d += line(p, whole ? 7 : 4);
    if (whole && Math.round(v) % label === 0) out.push(dir === 'h' ? `<text x="${p + 2}" y="9">${Math.round(v)}</text>` : `<text transform="translate(9 ${p - 2}) rotate(-90)">${Math.round(v)}</text>`);
  }
  const band = dir === 'h' ? `<rect class="rl-on" x="${from}" y="0" width="${size * k}" height="18"/>` : `<rect class="rl-on" x="0" y="${from}" width="18" height="${size * k}"/>`;
  const marksSvg = marks.map(([a, b]) => (dir === 'h' ? `<rect class="rl-sel" x="${from + a * k}" y="15" width="${Math.max(1, (b - a) * k)}" height="3"/>` : `<rect class="rl-sel" x="15" y="${from + a * k}" width="3" height="${Math.max(1, (b - a) * k)}"/>`)).join('');
  return `<svg width="${dir === 'h' ? len : 18}" height="${dir === 'h' ? 18 : len}">${band}<path d="${d}"/>${out.join('')}${marksSvg}</svg>`;
}
