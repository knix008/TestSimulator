// Helpers that build template and sample documents (DOM-free, usable in Node tests).
//
//   const d = new Deck({ title, theme, size, lang, animate, transition, style });
//   d.cover({...}); d.bullets({...}); ... d.page({ elements });
//   return d.done();
//
// Element factories (text, shape, line, icon, table, chart, group) take slide pixel
// coordinates. Text sizes are estimated (fitSize) so the text fits its box at the declared
// size; boxes also get autofit 'shrink' as a fallback for the editor.
import { newDoc, makeElement, makeTable, textBody, paragraph, cloneSlide, resolveColor } from '../core/model.js';
import { uid } from '../core/util.js';
import { shapeGeometry } from '../render/shapes.js';

export const tr = (lang) => (ko, en) => (lang === 'ko' ? ko : en);

// ── colours ──

export const solid = (color) => ({ type: 'solid', color });
export const grad = (angle, ...colors) => ({ type: 'gradient', kind: 'linear', angle, stops: colors.map((c, i) => ({ pos: i / Math.max(1, colors.length - 1), color: c })) });
export const rgrad = (...colors) => ({ type: 'gradient', kind: 'radial', angle: 0, stops: colors.map((c, i) => ({ pos: i / Math.max(1, colors.length - 1), color: c })) });
const NONE = { type: 'none' };

function lum(hex) {
  const m = /^#([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return 0.5;
  const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toFill(f) {
  if (f == null || f === 'none') return NONE;
  if (typeof f === 'string') return solid(f);
  return f;
}
function toLine(l) {
  const base = { color: 'theme:text', width: 0, dash: 'solid', head: 'none', tail: 'none' };
  if (!l) return base;
  if (typeof l === 'string') return { ...base, color: l, width: 2 };
  return { ...base, ...l };
}

// ── text measuring (estimate) ──

const PX = 4 / 3; // pt → px
function charW(ch) {
  const c = ch.codePointAt(0);
  if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x4e00 && c <= 0x9fff)
    || (c >= 0x3000 && c <= 0x303f) || (c >= 0xff00 && c <= 0xffef)) return 1.0;
  if (c >= 0x2600 && c <= 0x27bf) return 1.05; // symbols
  if (c > 0x1f000) return 1.2; // emoji
  if (ch === ' ') return 0.3;
  if ('il.,:;|!\'`'.includes(ch)) return 0.3;
  if ('mwMW@%'.includes(ch)) return 0.9;
  if (/[A-Z0-9]/.test(ch)) return 0.66;
  if (c >= 0x2010 && c <= 0x2027) return 0.6;
  return 0.56;
}
function strW(s, sizePt, bold) {
  let w = 0;
  for (const ch of s) w += charW(ch);
  return w * sizePt * PX * (bold ? 1.08 : 1) * 1.05;
}
/** Number of wrapped lines of one paragraph. */
export function lineCount(str, widthPx, sizePt, bold = false) {
  if (!str) return 1;
  const space = strW(' ', sizePt, bold);
  let lines = 1, x = 0;
  for (const word of String(str).split(' ')) {
    let ww = strW(word, sizePt, bold);
    if (x > 0 && x + space + ww > widthPx) { lines++; x = 0; }
    else if (x > 0) x += space;
    while (ww > widthPx) { lines++; ww -= widthPx; } // long word breaks
    x += ww;
  }
  return lines;
}

/** Height (px) of paragraphs [{ text, size, b, bullet, level, lh, before, after }] in a box of width w. */
export function textHeightPx(paras, widthPx) {
  let h = 0;
  for (const p of paras) {
    const size = p.size;
    const indent = ((p.level || 0) * 1.4 * size + (p.bullet ? size * 1.1 : 0)) * PX;
    const n = lineCount(p.text, Math.max(10, widthPx - indent), size, p.b);
    // mixed fonts (Latin face + Korean fallback) make line boxes a little taller than lh
    h += n * size * PX * Math.max(p.lh || 1.15, 1.15) * 1.08 + ((p.before || 0) + (p.after || 0)) * PX;
  }
  return h;
}

/** Largest font size (pt, ≤ max) at which the paragraphs fit w × h (px, inner box). */
export function fitSize(paras, w, h, max, min = 8) {
  for (let s = max; s > min; s -= s > 24 ? 2 : 1) {
    const scaled = paras.map((p) => ({ ...p, size: s * (p.rel || 1), before: (p.before || 0) * s / max, after: (p.after || 0) * s / max }));
    if (textHeightPx(scaled, w) <= h) return s;
  }
  return min;
}

// ── element factories ──

function common(o) {
  const c = {};
  for (const k of ['name', 'rot', 'opacity', 'shadow', 'flipH', 'flipV', 'link', 'locked', 'bleed', 'placeholder', 'match', 'hidden']) if (o[k] !== undefined) c[k] = o[k];
  if (o.id) c.id = o.id;
  if (o.shadow === true) c.shadow = { color: '#00000040', blur: 14, dx: 0, dy: 6 };
  return c;
}

/**
 * Normalise content to paragraph specs. content: string ('\n' = new paragraph) or array of
 * string | { text, size?(rel), b, i, color, bullet, level, align, runs:[{text,...}] }.
 * A string starting with '- ' or '• ' is a bullet; '  - ' a level-1 bullet; '1. ' numbered.
 */
function paraSpecs(content, o) {
  const items = Array.isArray(content) ? content : String(content ?? '').split('\n');
  return items.map((it) => {
    let p = typeof it === 'string' ? { text: it } : { ...it };
    if (typeof it === 'string') {
      let m;
      if ((m = /^( *)[-•] (.*)$/.exec(it))) p = { text: m[2], bullet: 'char', level: m[1].length >= 2 ? 1 : 0 };
      else if ((m = /^(\d+)\. (.*)$/.exec(it))) p = { text: m[2], bullet: 'num' };
    }
    if (p.runs) p.text = p.runs.map((r) => r.text).join('');
    if (o.bullets && p.bullet === undefined) p.bullet = 'char';
    return p;
  });
}

function buildParagraphs(specs, size, o) {
  return specs.map((p, i) => {
    const s = Math.round(size * (p.rel || 1) * 2) / 2;
    const run = {
      size: s, color: p.color || o.color || 'theme:text', b: p.b ?? o.b ?? false, i: p.i ?? o.i ?? false,
      font: p.font || o.font || (o.heading ? 'theme:heading' : undefined),
    };
    if (o.spacing || p.spacing) run.spacing = p.spacing ?? o.spacing;
    if (o.caps) run.caps = true;
    if (o.textShadow) run.shadow = true;
    if (!run.font) delete run.font;
    if (!run.b) delete run.b;
    if (!run.i) delete run.i;
    const bullet = p.bullet === 'num' ? { type: 'num', style: '1.', start: 1 } : p.bullet ? { type: 'char', char: o.bulletChar || '•' } : null;
    const para = paragraph('', {
      align: p.align || o.align || 'left', level: p.level || 0, bullet,
      lineHeight: p.lh || o.lh || 1.15, spaceBefore: i ? (p.before ?? o.before ?? 0) : 0, spaceAfter: p.after ?? o.after ?? 0,
    });
    if (bullet && o.bulletColor) para.bulletColor = o.bulletColor;
    para.runs = p.runs ? p.runs.map((r) => ({ ...run, ...r, size: r.rel ? Math.round(s * r.rel) : s })) : [{ ...run, text: p.text }];
    for (const r of para.runs) delete r.rel;
    return para;
  });
}

function makeBody(content, w, h, o) {
  const inset = o.inset || { l: 10, t: 6, r: 10, b: 6 };
  const specs = paraSpecs(content, o);
  const lh = o.lh || 1.15;
  const measure = specs.map((p, i) => ({ text: p.text, rel: p.rel || 1, b: p.b ?? o.b, bullet: !!p.bullet, level: p.level || 0, lh: p.lh || lh, before: i ? (p.before ?? o.before ?? 0) : 0, after: p.after ?? o.after ?? 0 }));
  const max = o.size || o.max || 24;
  const size = o.noFit ? max : fitSize(measure, w - inset.l - inset.r, h - inset.t - inset.b, max, o.min || 7);
  return textBody(buildParagraphs(specs, size, o), { vAlign: o.vAlign || 'top', inset, autofit: o.autofit || 'shrink', wrap: true, columns: o.columns || 1 });
}

/** A text box. */
export function text(x, y, w, h, content, o = {}) {
  return makeElement('text', {
    x, y, w, h, ...common(o),
    fill: toFill(o.fill), line: toLine(o.line),
    text: makeBody(content, o.columns > 1 ? (w - 20 * (o.columns - 1)) / o.columns : w, o.columns > 1 ? h * o.columns * 0.92 : h, o),
  });
}

/** A preset shape, optionally with text (o.text, o.size, o.color …). */
export function shape(kind, x, y, w, h, o = {}) {
  let body = null;
  if (o.text != null) {
    const tr2 = shapeGeometry(kind, w, h, o.adj || null).text;
    body = makeBody(o.text, tr2.w, tr2.h, { align: 'center', vAlign: 'middle', color: '#ffffff', ...o, fill: undefined, line: undefined });
  }
  return makeElement('shape', {
    x, y, w, h, ...common(o), shape: kind, adj: o.adj || null,
    fill: toFill(o.fill === undefined ? 'theme:accent1' : o.fill), line: toLine(o.line), text: body,
  });
}

/** A straight (or elbow / curved) line from (x1,y1) to (x2,y2); o.tail / o.head arrow kinds. */
export function line(x1, y1, x2, y2, o = {}) {
  const fx = x2 < x1, fy = y2 < y1;
  return makeElement('line', {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), ...common(o),
    flipH: fx, flipV: fy,
    line: toLine({ color: o.color || 'theme:text', width: o.width ?? 3, dash: o.dash || 'solid', head: o.head || 'none', tail: o.tail || 'none' }),
    lineKind: o.kind || 'straight', connector: null,
  });
}

export function icon(name, x, y, size, color = 'theme:accent1', o = {}) {
  return makeElement('icon', { x, y, w: size, h: o.h || size, icon: name, color, ...common(o) });
}

/**
 * A table: rows = [[cell, …], …] (strings). o.cols = relative column widths, o.rowH, o.size,
 * o.header (default true), o.align = per-column alignments, o.on = header text colour.
 */
export function table(x, y, w, rows, o = {}) {
  const nR = rows.length, nC = rows[0].length;
  const rowH = o.rowH || 44;
  const t = makeTable(nR, nC, w, rowH * nR);
  const rel = o.cols || Array(nC).fill(1);
  const sum = rel.reduce((a, b) => a + b, 0);
  t.cols = rel.map((r) => Math.round((r / sum) * w));
  t.cols[nC - 1] = w - t.cols.slice(0, -1).reduce((a, b) => a + b, 0);
  const inset = { l: 8, t: 4, r: 8, b: 4 };
  // one font size for the whole table
  let size = o.size || 16;
  for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) {
    const s = fitSize([{ text: String(rows[r][c] ?? ''), b: r === 0 }], t.cols[c] - inset.l - inset.r - 4, rowH - inset.t - inset.b, size, 8);
    size = Math.min(size, s);
  }
  rows.forEach((row, r) => row.forEach((cell, c) => {
    const head = (o.header ?? true) && r === 0;
    const run = { size, color: head ? (o.on || '#ffffff') : (o.color || 'theme:text') };
    if (head || (o.boldFirst && c === 0)) run.b = true;
    t.rows[r].cells[c].text = textBody([paragraph(String(cell ?? ''), { align: o.align?.[c] || (c === 0 ? 'left' : 'center') }, run)], { vAlign: 'middle', inset });
  }));
  t.rows.forEach((r) => { r.h = rowH; });
  return makeElement('table', {
    x, y, w, h: rowH * nR, ...common(o), cols: t.cols, rows: t.rows,
    style: { header: o.header ?? true, banded: o.banded ?? true, firstCol: !!o.firstCol, borderColor: o.borderColor || '#00000022', borderWidth: o.borderWidth ?? 1, accent: o.accent || 'theme:accent1' },
  });
}

export function chart(x, y, w, h, model, o = {}) {
  return makeElement('chart', {
    x, y, w, h, ...common(o),
    chart: { kind: 'column', categories: [], series: [], title: '', legend: 'bottom', labels: false, stacked: false, gridlines: true, ...model },
  });
}

export function group(children, o = {}) {
  const x0 = Math.min(...children.map((c) => c.x)), y0 = Math.min(...children.map((c) => c.y));
  const x1 = Math.max(...children.map((c) => c.x + c.w)), y1 = Math.max(...children.map((c) => c.y + c.h));
  return makeElement('group', { x: x0, y: y0, w: x1 - x0, h: y1 - y0, ...common(o), children });
}

export function anim(el, effect, o = {}) {
  const a = { id: uid('a'), target: el.id, kind: o.kind || 'entrance', effect, start: o.start || 'click', duration: o.dur ?? 0.5, delay: o.delay ?? 0, repeat: 1, byParagraph: !!o.byParagraph };
  if (o.dir) a.direction = o.dir;
  return a;
}

export const trans = (effect, o = {}) => ({ effect, duration: o.dur ?? 0.8, direction: o.dir || 'left', advance: { onClick: true, after: o.after ?? null } });

// ── deck builder ──

/**
 * Builds one document. style: content slide header look ('bar' | 'band' | 'side' | 'plain');
 * cover: cover look ('center' | 'split' | 'band' | 'corner'); animate: add builds.
 */
export class Deck {
  constructor({ title = '', theme = 'basic-white', size = '16:9', lang = 'ko', animate = false, transition = null, style = 'bar', cover = 'center', author = '', autoNotes = false }) {
    this.autoNotes = autoNotes;
    this.doc = newDoc({ title, theme, preset: size, author });
    this.doc.slides = [];
    // documents (letters, posters, cards) draw their own decoration
    if (!['16:9', '4:3', '16:10'].includes(size)) this.doc.master.elements = [];
    this.lang = lang;
    this.t = tr(lang);
    this.W = this.doc.size.w;
    this.H = this.doc.size.h;
    this.k = Math.min(this.W / 1280, this.H / 720);
    this.animate = animate;
    this.transition = transition;
    this.style = style;
    this.coverStyle = cover;
    this.colors = this.doc.theme.colors;
    this.dark = lum(this.colors.bg) < 0.3;
  }

  /** Resolved colour. */
  c(ref) { return resolveColor(ref, this.doc.theme); }
  /** Readable text colour on top of a fill colour. */
  on(ref) {
    const c = this.c(ref);
    return contrast(c, '#ffffff') >= contrast(c, '#1a1a1a') ? '#ffffff' : '#1a1a1a';
  }
  acc(i) { return `theme:accent${(i % 6) + 1}`; }
  /** A card fill that keeps theme text readable. */
  card() { return this.dark ? '#ffffff14' : '#ffffff'; }
  cardLine() { return { color: this.dark ? '#ffffff30' : '#00000018', width: 1 }; }

  /** Add a slide. */
  page({ elements = [], notes = '', transition, animations = [], layout = 'blank', bg = null, hideMaster = false } = {}) {
    const s = {
      id: uid('s'), layout, background: bg ? toFill(bg) : null, hidden: false, hideMaster,
      elements, notes, transition: transition || this.transition || trans('none'), animations, comments: [],
    };
    if (s.transition.effect === 'none' && !transition) s.transition = trans('none');
    this.doc.slides.push(s);
    return s;
  }

  /** A copy of `slide` for a morph (Magic Move) transition; edit(elsByName) moves things. */
  transform(slide, edit, { notes = '', dur = 1.2 } = {}) {
    const c = cloneSlide(slide);
    c.animations = [];
    c.notes = notes;
    c.transition = trans('transform', { dur });
    const by = {};
    for (const e of c.elements) if (e.name) by[e.name] = e;
    edit(by, c);
    this.doc.slides.push(c);
    return c;
  }

  done() {
    if (this.autoNotes) {
      // speaker notes for slides that have none: the slide's own talking points
      for (const s of this.doc.slides) {
        if (s.notes) continue;
        const parts = [];
        const visit = (list) => {
          for (const e of list) {
            if (e.type === 'group') { visit(e.children); continue; }
            const tb = e.text;
            if (!tb?.paragraphs) continue;
            const str = tb.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).filter(Boolean).join(' / ');
            if (str && !parts.includes(str) && str.length > 1) parts.push(str);
          }
        };
        visit(s.elements);
        if (parts.length) s.notes = `${this.t('요점', 'Talking points')}: ${parts.slice(0, 6).join(' · ')}`;
      }
    }
    return this.doc;
  }

  // ── building blocks ──

  /** Content slide title + decoration (by style). Returns elements. */
  header(title, o = {}) {
    const { W } = this, k = this.k;
    const els = [];
    if (this.style === 'band') {
      els.push(shape('rect', 0, 0, W, 112 * k, { fill: 'theme:accent1', name: 'Header band' }));
      els.push(text(56 * k, 18 * k, W - 112 * k, 80 * k, title, { size: 32, b: true, heading: true, color: this.on('theme:accent1'), vAlign: 'middle', name: 'Title', placeholder: o.ph ? 'title' : undefined }));
    } else if (this.style === 'side') {
      els.push(shape('rect', 56 * k, 46 * k, 10 * k, 66 * k, { fill: 'theme:accent1', name: 'Title mark' }));
      els.push(text(80 * k, 36 * k, W - 150 * k, 86 * k, title, { size: 34, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Title' }));
    } else if (this.style === 'plain') {
      els.push(text(64 * k, 34 * k, W - 128 * k, 84 * k, title, { size: 34, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Title' }));
      els.push(line(64 * k, 124 * k, W - 64 * k, 124 * k, { color: 'theme:accent3', width: 1.5, name: 'Title rule' }));
    } else {
      els.push(text(64 * k, 32 * k, W - 128 * k, 84 * k, title, { size: 34, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Title' }));
      els.push(shape('roundRect', 74 * k, 120 * k, 72 * k, 7 * k, { fill: 'theme:accent1', adj: [0.5], name: 'Title bar' }));
    }
    return els;
  }
  get top() { return (this.style === 'band' ? 140 : 152) * this.k; }

  /** Entrance builds: first on click, rest after the previous one. */
  build(slide, els, effect = 'rise', o = {}) {
    if (!this.animate) return slide;
    els.forEach((e, i) => slide.animations.push(anim(e, effect, { start: i === 0 ? (o.first || 'click') : (o.rest || 'after'), dur: o.dur ?? 0.5, delay: o.delay ?? 0, dir: o.dir })));
    return slide;
  }

  cover({ title, subtitle = '', kicker = '', icon: ic = null, date = '', notes = '', style, transition }) {
    const { W, H } = this, k = this.k;
    const st = style || this.coverStyle;
    const els = [];
    let titleEl, subEl;
    if (st === 'split') {
      els.push(shape('rect', 0, 0, W * 0.42, H, { fill: grad(150, 'theme:accent1', 'theme:accent2'), name: 'Panel' }));
      els.push(shape('ellipse', W * 0.21 - 150 * k, H / 2 - 150 * k, 300 * k, 300 * k, { fill: '#ffffff26', name: 'Halo' }));
      if (ic) els.push(icon(ic, W * 0.21 - 90 * k, H / 2 - 90 * k, 180 * k, '#ffffff', { name: 'Cover icon' }));
      if (kicker) els.push(text(W * 0.48, 170 * k, W * 0.46, 44 * k, kicker, { size: 16, b: true, color: 'theme:accent1', spacing: 2, caps: true, name: 'Kicker' }));
      titleEl = text(W * 0.48, 220 * k, W * 0.46, 200 * k, title, { size: 46, b: true, heading: true, color: 'theme:title', vAlign: 'bottom', name: 'Title' });
      subEl = text(W * 0.48, 440 * k, W * 0.46, 110 * k, subtitle, { size: 22, color: 'theme:text', name: 'Subtitle' });
      els.push(titleEl, subEl);
      if (date) els.push(text(W * 0.48, H - 110 * k, W * 0.46, 40 * k, date, { size: 14, color: 'theme:text', name: 'Date' }));
    } else if (st === 'band') {
      els.push(shape('rect', 0, H * 0.3, W, H * 0.4, { fill: grad(90, 'theme:accent1', 'theme:accent2'), name: 'Band' }));
      if (ic) els.push(icon(ic, W - 230 * k, H * 0.3 + 40 * k, 128 * k, '#ffffffcc', { name: 'Cover icon' }));
      if (kicker) els.push(text(80 * k, H * 0.3 - 60 * k, W - 160 * k, 44 * k, kicker, { size: 16, b: true, color: 'theme:accent1', spacing: 2, caps: true, name: 'Kicker' }));
      titleEl = text(80 * k, H * 0.3 + 30 * k, W - (ic ? 340 : 160) * k, 150 * k, title, { size: 48, b: true, heading: true, color: this.on('theme:accent1'), vAlign: 'middle', name: 'Title', textShadow: true });
      subEl = text(80 * k, H * 0.7 + 24 * k, W - 160 * k, 90 * k, subtitle, { size: 22, color: 'theme:text', name: 'Subtitle' });
      els.push(titleEl, subEl);
      if (date) els.push(text(80 * k, H - 76 * k, W - 160 * k, 40 * k, date, { size: 14, color: 'theme:text', align: 'right', name: 'Date' }));
    } else if (st === 'corner') {
      els.push(shape('rtTriangle', W - 420 * k, H - 420 * k, 420 * k, 420 * k, { fill: 'theme:accent1', flipH: true, name: 'Corner', opacity: 0.9 }));
      els.push(shape('rtTriangle', W - 260 * k, H - 260 * k, 260 * k, 260 * k, { fill: 'theme:accent2', flipH: true, name: 'Corner 2' }));
      els.push(shape('ellipse', W - 250 * k, 60 * k, 150 * k, 150 * k, { fill: 'none', line: { color: 'theme:accent3', width: 6 }, name: 'Ring' }));
      if (ic) els.push(icon(ic, W - 215 * k, 95 * k, 80 * k, 'theme:accent3', { name: 'Cover icon' }));
      if (kicker) els.push(text(80 * k, 150 * k, 800 * k, 44 * k, kicker, { size: 16, b: true, color: 'theme:accent1', spacing: 2, caps: true, name: 'Kicker' }));
      titleEl = text(80 * k, 200 * k, 820 * k, 220 * k, title, { size: 52, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Title' });
      subEl = text(80 * k, 430 * k, 760 * k, 110 * k, subtitle, { size: 22, color: 'theme:text', name: 'Subtitle' });
      els.push(titleEl, subEl);
      if (date) els.push(text(80 * k, H - 100 * k, 600 * k, 40 * k, date, { size: 14, color: 'theme:text', name: 'Date' }));
    } else {
      els.push(shape('ellipse', -160 * k, -200 * k, 520 * k, 520 * k, { fill: 'theme:accent1', opacity: 0.14, bleed: true, name: 'Bubble 1' }));
      els.push(shape('ellipse', W - 300 * k, H - 260 * k, 420 * k, 420 * k, { fill: 'theme:accent2', opacity: 0.16, bleed: true, name: 'Bubble 2' }));
      if (ic) els.push(icon(ic, W / 2 - 44 * k, 110 * k, 88 * k, 'theme:accent1', { name: 'Cover icon' }));
      if (kicker) els.push(text(W * 0.1, 210 * k, W * 0.8, 40 * k, kicker, { size: 16, b: true, color: 'theme:accent1', spacing: 2, caps: true, align: 'center', name: 'Kicker' }));
      titleEl = text(W * 0.08, 250 * k, W * 0.84, 180 * k, title, { size: 52, b: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', name: 'Title' });
      els.push(shape('roundRect', W / 2 - 50 * k, 444 * k, 100 * k, 6 * k, { fill: 'theme:accent1', adj: [0.5], name: 'Rule' }));
      subEl = text(W * 0.12, 470 * k, W * 0.76, 100 * k, subtitle, { size: 22, color: 'theme:text', align: 'center', name: 'Subtitle' });
      els.push(subEl);
      els.push(titleEl);
      if (date) els.push(text(W * 0.2, H - 96 * k, W * 0.6, 40 * k, date, { size: 14, color: 'theme:text', align: 'center', name: 'Date' }));
    }
    const s = this.page({ elements: els, notes, layout: 'title', transition });
    if (this.animate) {
      s.animations.push(anim(titleEl, 'fade', { start: 'with', dur: 0.8 }));
      s.animations.push(anim(subEl, 'rise', { start: 'after', delay: 0.1 }));
    }
    return s;
  }

  section({ num = '', title, sub = '', notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = [
      shape('rect', 0, 0, W * 0.34, H, { fill: 'theme:accent1', name: 'Panel' }),
      text(40 * k, H / 2 - 110 * k, W * 0.34 - 80 * k, 220 * k, num, { size: 120, b: true, heading: true, color: this.on('theme:accent1'), align: 'center', vAlign: 'middle', name: 'Number' }),
      text(W * 0.38, H / 2 - 120 * k, W * 0.56, 150 * k, title, { size: 44, b: true, heading: true, color: 'theme:title', vAlign: 'bottom', name: 'Title' }),
      text(W * 0.38, H / 2 + 44 * k, W * 0.56, 100 * k, sub, { size: 20, color: 'theme:text', name: 'Subtitle' }),
    ];
    const s = this.page({ elements: els, notes, layout: 'section', transition: transition || trans('push', { dir: 'up' }) });
    return this.build(s, [els[2], els[3]], 'fly', { first: 'with', dir: 'right' });
  }

  bullets({ title, items, side = null, notes = '', transition, size = 30 }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const y = this.top;
    const bw = side ? 650 * k : W - 128 * k;
    const body = text(64 * k, y + 10 * k, bw, H - y - 60 * k, items, { max: size, bullets: true, after: 16, bulletColor: 'theme:accent1', name: 'Content', lh: 1.2 });
    els.push(body);
    const extra = [];
    if (side?.icon) {
      const px = 760 * k, pw = W - px - 64 * k, ph = H - y - 70 * k;
      extra.push(shape('roundRect', px, y + 10 * k, pw, ph, { fill: grad(135, 'theme:accent1', 'theme:accent2'), adj: [0.08], shadow: true, name: 'Side panel' }));
      extra.push(icon(side.icon, px + pw / 2 - 90 * k, y + 60 * k, 180 * k, this.on('theme:accent1'), { name: 'Side icon' }));
      if (side.caption) extra.push(text(px + 24 * k, y + 270 * k, pw - 48 * k, ph - 280 * k, side.caption, { max: 22, b: true, align: 'center', vAlign: 'middle', color: this.on('theme:accent1'), name: 'Side caption' }));
    } else if (side?.chart) {
      extra.push(chart(740 * k, y, W - 740 * k - 50 * k, H - y - 50 * k, side.chart, { name: 'Chart' }));
    } else if (side?.stat) {
      const px = 780 * k, pw = W - px - 64 * k;
      extra.push(shape('ellipse', px + pw / 2 - 170 * k, y + 20 * k, 340 * k, 340 * k, { fill: 'theme:accent1', shadow: true, text: side.stat, size: 60, b: true, color: this.on('theme:accent1'), name: 'Stat' }));
      extra.push(text(px, y + 380 * k, pw, 120 * k, side.label || '', { max: 20, align: 'center', name: 'Stat label' }));
    }
    els.push(...extra);
    const s = this.page({ elements: els, notes, layout: 'title-content', transition });
    if (this.animate) {
      s.animations.push(anim(body, 'fade', { start: 'click', byParagraph: true }));
      if (extra.length) s.animations.push(anim(extra[0], 'zoom', { start: 'with', delay: 0.2 }));
    }
    return s;
  }

  /** 2..4 cards: items [{ icon, head, body }]. */
  cards({ title, items, notes = '', transition, intro = '' }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    let y = this.top + 10 * k;
    if (intro) { els.push(text(64 * k, y - 8 * k, W - 128 * k, 50 * k, intro, { max: 20, color: 'theme:text', name: 'Intro' })); y += 50 * k; }
    const n = items.length, gap = 28 * k;
    const cw = (W - 128 * k - gap * (n - 1)) / n, avail = H - y - 50 * k, ch = Math.min(avail, 400 * k);
    y += (avail - ch) / 2;
    const groups = items.map((it, i) => {
      const x = 64 * k + i * (cw + gap);
      const kids = [
        shape('roundRect', x, y, cw, ch, { fill: this.card(), line: this.cardLine(), adj: [0.06], shadow: this.dark ? undefined : { color: '#0000001f', blur: 16, dx: 0, dy: 6 }, name: `Card ${i + 1}` }),
        shape('ellipse', x + cw / 2 - 46 * k, y + 28 * k, 92 * k, 92 * k, { fill: this.acc(i), name: `Badge ${i + 1}` }),
        icon(it.icon || 'star', x + cw / 2 - 26 * k, y + 48 * k, 52 * k, this.on(this.acc(i)), { name: `Icon ${i + 1}` }),
        text(x + 16 * k, y + 136 * k, cw - 32 * k, 64 * k, it.head, { max: 24, b: true, align: 'center', vAlign: 'middle', color: 'theme:title', heading: true, name: `Head ${i + 1}` }),
        text(x + 16 * k, y + 204 * k, cw - 32 * k, ch - 220 * k, it.body || '', { max: 20, align: 'center', color: 'theme:text', lh: 1.3, name: `Body ${i + 1}` }),
      ];
      return group(kids, { name: `Card group ${i + 1}` });
    });
    els.push(...groups);
    const s = this.page({ elements: els, notes, layout: 'title-content', transition });
    return this.build(s, groups, 'rise');
  }

  /** SmartArt-like horizontal process: steps [{ head, body }]. */
  process({ title, steps, notes = '', transition, shape: kind = 'chevron' }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const n = steps.length, y = this.top + 40 * k;
    const left = 64 * k, total = W - 128 * k, overlap = kind === 'chevron' ? 18 * k : -14 * k;
    const sw = (total + overlap * (n - 1)) / n;
    const parts = [];
    steps.forEach((st, i) => {
      const x = left + i * (sw - overlap);
      const shp = shape(i === 0 && kind === 'chevron' ? 'homePlate' : kind, x, y, sw, 120 * k, { fill: this.acc(i), text: st.head, max: 22, b: true, color: this.on(this.acc(i)), adj: kind === 'chevron' ? [0.3] : null, name: `Step ${i + 1}` });
      const num = text(x + 10 * k, y + 138 * k, sw - 30 * k, 44 * k, `${String(i + 1).padStart(2, '0')}`, { size: 26, b: true, color: this.acc(i), heading: true, name: `Step number ${i + 1}` });
      const body = text(x + 10 * k, y + 184 * k, sw - 30 * k, H - y - 240 * k, st.body || '', { max: 22, lh: 1.3, name: `Step text ${i + 1}` });
      parts.push(group([shp, num, body], { name: `Step group ${i + 1}` }));
    });
    els.push(...parts);
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, parts, 'wipe', { dir: 'left' });
  }

  /** Cycle diagram: nodes around a ring with arrows. */
  cycle({ title, steps, center = '', notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const cx = W * 0.34, cy = this.top + (H - this.top - 30 * k) / 2, R = Math.min(200 * k, (H - this.top - 150 * k) / 2);
    els.push(shape('donut', cx - R, cy - R, R * 2, R * 2, { fill: 'theme:accent1', opacity: 0.18, adj: [0.06], name: 'Ring' }));
    if (center) els.push(shape('ellipse', cx - 90 * k, cy - 90 * k, 180 * k, 180 * k, { fill: 'theme:accent1', text: center, max: 22, b: true, color: this.on('theme:accent1'), shadow: true, name: 'Center' }));
    const n = steps.length, nodes = [];
    const nr = 62 * k;
    steps.forEach((st, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const x = cx + R * Math.cos(a), y = cy + R * Math.sin(a);
      nodes.push(shape('ellipse', x - nr, y - nr, nr * 2, nr * 2, { fill: this.acc(i + 1), text: String(i + 1), size: 30, b: true, color: this.on(this.acc(i + 1)), line: { color: this.c('theme:bg'), width: 4 }, name: `Node ${i + 1}` }));
    });
    els.push(...nodes);
    // legend list at right
    const lx = W * 0.62, lw = W - lx - 56 * k, rowH = Math.min(100 * k, (H - this.top - 50 * k) / n);
    const rows = steps.map((st, i) => group([
      shape('ellipse', lx, this.top + i * rowH + 8 * k, 40 * k, 40 * k, { fill: this.acc(i + 1), text: String(i + 1), size: 16, b: true, color: this.on(this.acc(i + 1)), name: `Legend dot ${i + 1}` }),
      text(lx + 52 * k, this.top + i * rowH, lw - 52 * k, rowH - 6 * k, [{ text: st.head, b: true, color: 'theme:title' }, { text: st.body || '', rel: 0.8 }], { max: 20, name: `Legend ${i + 1}` }),
    ], { name: `Legend row ${i + 1}` }));
    els.push(...rows);
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    if (this.animate) nodes.forEach((nd, i) => { s.animations.push(anim(nd, 'pop', { start: i ? 'after' : 'click', dur: 0.35 })); s.animations.push(anim(rows[i], 'fade', { start: 'with' })); });
    return s;
  }

  timeline({ title, events, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const y = this.top + (H - this.top) / 2 - 20 * k;
    els.push(line(56 * k, y, W - 56 * k, y, { color: 'theme:accent1', width: 5, tail: 'triangle', name: 'Axis' }));
    const n = events.length;
    const bw = Math.min(260 * k, ((W - 140 * k) / Math.max(1, n - 1)) * 1.6, W - 160 * k);
    const x0 = 56 * k + bw / 2, x1 = W - 90 * k - bw / 2;
    const step = n > 1 ? (x1 - x0) / (n - 1) : 0;
    const items = events.map((ev, i) => {
      const x = n === 1 ? W / 2 : x0 + i * step;
      const up = i % 2 === 0;
      const kids = [
        line(x, up ? y - 70 * k : y, x, up ? y : y + 70 * k, { color: this.acc(i), width: 2, dash: 'dot', name: `Tick ${i + 1}` }),
        shape(i % 2 ? 'diamond' : 'ellipse', x - 16 * k, y - 16 * k, 32 * k, 32 * k, { fill: this.acc(i), line: { color: this.c('theme:bg'), width: 4 }, name: `Dot ${i + 1}` }),
        text(x - bw / 2, up ? y - 210 * k : y + 74 * k, bw, 48 * k, ev.date, { size: 26, b: true, color: this.acc(i), align: 'center', heading: true, vAlign: up ? 'bottom' : 'top', name: `Date ${i + 1}` }),
        text(x - bw / 2, up ? y - 160 * k : y + 122 * k, bw, 88 * k, ev.head, { max: 21, align: 'center', vAlign: up ? 'bottom' : 'top', name: `Event ${i + 1}` }),
      ];
      return group(kids, { name: `Milestone ${i + 1}` });
    });
    els.push(...items);
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, items, 'fade');
  }

  chartSlide({ title, chart: model, points = [], notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const y = this.top;
    const cw = points.length ? 770 * k : W - 128 * k;
    const ch = chart(56 * k, y, cw, H - y - 40 * k, model, { name: 'Chart' });
    els.push(ch);
    let side = null;
    if (points.length) {
      const px = 860 * k, pw = W - px - 56 * k;
      els.push(shape('roundRect', px, y + 10 * k, pw, H - y - 70 * k, { fill: this.card(), line: this.cardLine(), adj: [0.06], name: 'Points panel' }));
      side = text(px + 16 * k, y + 26 * k, pw - 32 * k, H - y - 104 * k, points, { max: 20, bullets: true, bulletChar: '✓', bulletColor: 'theme:accent3', after: 12, lh: 1.25, name: 'Key points' });
      els.push(side);
    }
    const s = this.page({ elements: els, notes, layout: 'title-content', transition });
    if (this.animate) { s.animations.push(anim(ch, 'wipe', { start: 'click', dir: 'up', dur: 0.9 })); if (side) s.animations.push(anim(side, 'fade', { start: 'after', byParagraph: true })); }
    return s;
  }

  tableSlide({ title, rows, cols, note = '', notes = '', transition, align, rowH }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const y = this.top + 6 * k;
    const avail = H - y - (note ? 110 : 60) * k;
    const rh = rowH || Math.min(58 * k, avail / rows.length);
    const tb = table(64 * k, y, W - 128 * k, rows, { cols, rowH: rh, size: 21, align, on: this.on('theme:accent1'), name: 'Table' });
    els.push(tb);
    if (note) els.push(text(64 * k, y + rh * rows.length + 16 * k, W - 128 * k, 60 * k, note, { max: 16, i: true, color: 'theme:text', name: 'Table note' }));
    const s = this.page({ elements: els, notes, layout: 'title-content', transition });
    return this.build(s, [tb], 'fade');
  }

  compare({ title, left, right, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const y = this.top + 6 * k, pw = (W - 128 * k - 60 * k) / 2, ph = H - y - 50 * k;
    const panel = (x, side, i) => group([
      shape('roundRect', x, y, pw, ph, { fill: this.card(), line: this.cardLine(), adj: [0.05], name: `Panel ${i}` }),
      shape('round2SameRect', x, y, pw, 70 * k, { fill: this.acc(i - 1), adj: [0.3, 0], text: side.head, max: 24, b: true, color: this.on(this.acc(i - 1)), name: `Panel head ${i}` }),
      text(x + 20 * k, y + 90 * k, pw - 40 * k, ph - 110 * k, side.items, { max: 24, bullets: true, after: 10, bulletColor: this.acc(i - 1), name: `Panel text ${i}` }),
    ], { name: `Side ${i}` });
    const a = panel(64 * k, left, 1), b = panel(64 * k + pw + 60 * k, right, 2);
    const vs = shape('octagon', W / 2 - 38 * k, y + ph / 2 - 38 * k, 76 * k, 76 * k, { fill: 'theme:title', text: 'VS', size: 22, b: true, color: this.on('theme:title'), shadow: true, name: 'VS' });
    els.push(a, b, vs);
    const s = this.page({ elements: els, notes, layout: 'comparison', transition });
    return this.build(s, [a, b], 'fly', { dir: 'left' });
  }

  bigNumber({ value, label, sub = '', icon: ic = null, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = [];
    els.push(shape('ellipse', W / 2 - 330 * k, H / 2 - 330 * k, 660 * k, 660 * k, { fill: rgrad('theme:accent1', 'theme:bg'), opacity: 0.25, name: 'Glow' }));
    if (ic) els.push(icon(ic, W / 2 - 40 * k, 60 * k, 80 * k, 'theme:accent2', { name: 'Icon' }));
    const num = text(W * 0.1, 140 * k, W * 0.8, 250 * k, value, { size: 140, b: true, heading: true, color: 'theme:accent1', align: 'center', vAlign: 'middle', name: 'Number' });
    const lab = text(W * 0.1, 400 * k, W * 0.8, 70 * k, label, { max: 34, b: true, color: 'theme:title', align: 'center', name: 'Label' });
    const sb = text(W * 0.15, 476 * k, W * 0.7, 120 * k, sub, { max: 20, color: 'theme:text', align: 'center', name: 'Detail' });
    els.push(num, lab, sb);
    const s = this.page({ elements: els, notes, layout: 'big-number', transition });
    if (this.animate) { s.animations.push(anim(num, 'zoom', { start: 'with', dur: 0.8 })); s.animations.push(anim(num, 'pulse', { kind: 'emphasis', start: 'after' })); s.animations.push(anim(lab, 'rise', { start: 'after' })); }
    return s;
  }

  quote({ text: q, by = '', notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = [
      shape('rect', 0, 0, W, H, { fill: grad(135, 'theme:accent1', 'theme:accent2'), opacity: 0.12, name: 'Wash' }),
      icon('quote', 100 * k, 90 * k, 120 * k, 'theme:accent1', { name: 'Quote mark' }),
      text(160 * k, 200 * k, W - 320 * k, 260 * k, q, { max: 40, i: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', lh: 1.3, name: 'Quote' }),
      line(W / 2 - 60 * k, 490 * k, W / 2 + 60 * k, 490 * k, { color: 'theme:accent1', width: 3, name: 'Rule' }),
      text(160 * k, 510 * k, W - 320 * k, 60 * k, by, { max: 22, color: 'theme:text', align: 'center', name: 'Author' }),
    ];
    const s = this.page({ elements: els, notes, layout: 'quote', transition: transition || trans('fade') });
    return this.build(s, [els[2], els[4]], 'fade', { first: 'with' });
  }

  team({ title, people, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const n = people.length, cw = (W - 128 * k) / n, y = this.top + 30 * k;
    const r = Math.min(150 * k, cw - 40 * k);
    const ppl = people.map((p, i) => {
      const cx = 64 * k + cw * i + cw / 2;
      return group([
        shape('ellipse', cx - r / 2, y, r, r, { fill: grad(135, this.acc(i), this.acc(i + 1)), line: { color: this.c('theme:bg'), width: 5 }, shadow: true, name: `Avatar ${i + 1}` }),
        icon('user', cx - r * 0.28, y + r * 0.2, r * 0.56, this.on(this.acc(i)), { name: `Avatar icon ${i + 1}` }),
        text(cx - cw / 2 + 8 * k, y + r + 20 * k, cw - 16 * k, 48 * k, p.name, { max: 24, b: true, align: 'center', color: 'theme:title', name: `Name ${i + 1}` }),
        text(cx - cw / 2 + 8 * k, y + r + 68 * k, cw - 16 * k, 40 * k, p.role, { max: 17, align: 'center', color: this.acc(i), b: true, name: `Role ${i + 1}` }),
        text(cx - cw / 2 + 12 * k, y + r + 110 * k, cw - 24 * k, H - y - r - 150 * k, p.bio || '', { max: 17, align: 'center', lh: 1.3, name: `Bio ${i + 1}` }),
      ], { name: `Person ${i + 1}` });
    });
    els.push(...ppl);
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, ppl, 'pop');
  }

  /** KPI tiles: items [{ value, label, icon }]. */
  kpis({ title, items, notes = '', transition, foot = '' }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const n = items.length, gap = 24 * k, y = this.top + 20 * k;
    const tw = (W - 128 * k - gap * (n - 1)) / n, th = Math.min(300 * k, H - y - (foot ? 140 : 70) * k);
    const tiles = items.map((it, i) => {
      const x = 64 * k + i * (tw + gap);
      return group([
        shape('roundRect', x, y, tw, th, { fill: grad(160, this.acc(i), this.c(this.acc(i)) + 'cc'), adj: [0.08], shadow: true, name: `Tile ${i + 1}` }),
        icon(it.icon || 'chart-bar', x + 22 * k, y + 22 * k, 44 * k, this.on(this.acc(i)), { name: `Tile icon ${i + 1}` }),
        text(x + 12 * k, y + th * 0.3, tw - 24 * k, th * 0.36, it.value, { max: 54, b: true, heading: true, color: this.on(this.acc(i)), vAlign: 'middle', name: `Value ${i + 1}` }),
        text(x + 12 * k, y + th * 0.68, tw - 24 * k, th * 0.28, it.label, { max: 18, color: this.on(this.acc(i)), name: `Label ${i + 1}` }),
      ], { name: `KPI ${i + 1}` });
    });
    els.push(...tiles);
    if (foot) els.push(text(64 * k, y + th + 30 * k, W - 128 * k, 80 * k, foot, { max: 18, color: 'theme:text', name: 'Footnote' }));
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, tiles, 'grow');
  }

  pyramid({ title, levels, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const n = levels.length, top = this.top + 10 * k, ph = H - top - 50 * k, lh2 = ph / n, pw = 560 * k, x0 = 80 * k;
    const parts = [];
    levels.forEach((lv, i) => {
      const y = top + i * lh2;
      const wTop = (pw * i) / n, wBot = (pw * (i + 1)) / n;
      const x = x0 + (pw - wBot) / 2;
      const kind = i === 0 ? 'triangle' : 'trapezoid';
      const sh = shape(kind, x, y + 3 * k, wBot, lh2 - 6 * k, { fill: this.acc(i), adj: i === 0 ? [0.5] : [((wBot - wTop) / 2) / Math.max(1, Math.min(wBot, lh2 - 6 * k))], text: i === 0 ? '' : lv.head, max: 20, b: true, color: this.on(this.acc(i)), name: `Level ${i + 1}` });
      const lab = text(x0 + pw + 40 * k, y + 4 * k, W - x0 - pw - 100 * k, lh2 - 8 * k, [{ text: lv.head, b: true, color: this.acc(i) }, { text: lv.body || '', rel: 0.82 }], { max: 22, vAlign: 'middle', name: `Level text ${i + 1}` });
      const ln = line(x + wBot / 2 + wTop / 4 + 20 * k, y + lh2 / 2, x0 + pw + 34 * k, y + lh2 / 2, { color: this.acc(i), width: 1.5, dash: 'dash', tail: 'oval', name: `Leader ${i + 1}` });
      parts.push(group([sh, ln, lab], { name: `Tier ${i + 1}` }));
    });
    els.push(...parts.reverse());
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, [...parts], 'rise');
  }

  agenda({ title, items, notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const cols = items.length > 5 ? 2 : 1, per = Math.ceil(items.length / cols);
    const y0 = this.top + 10 * k, rowH = Math.min(92 * k, (H - y0 - 50 * k) / per), cw = (W - 128 * k - (cols - 1) * 40 * k) / cols;
    const rows = items.map((it, i) => {
      const c = Math.floor(i / per), r = i % per;
      const x = 64 * k + c * (cw + 40 * k), y = y0 + r * rowH;
      return group([
        shape('ellipse', x, y + (rowH - 60 * k) / 2, 60 * k, 60 * k, { fill: this.acc(i), text: String(i + 1), size: 22, b: true, color: this.on(this.acc(i)), name: `Agenda number ${i + 1}` }),
        text(x + 80 * k, y + 4 * k, cw - 90 * k, rowH - 8 * k, it, { max: 24, vAlign: 'middle', color: 'theme:text', name: `Agenda item ${i + 1}` }),
        line(x + 80 * k, y + rowH - 2 * k, x + cw, y + rowH - 2 * k, { color: 'theme:accent3', width: 1, dash: 'dot', name: `Agenda rule ${i + 1}` }),
      ], { name: `Agenda row ${i + 1}` });
    });
    els.push(...rows);
    const s = this.page({ elements: els, notes, layout: 'agenda', transition });
    return this.build(s, rows, 'fly', { dir: 'left', dur: 0.35 });
  }

  /** 2×2 (or n) grid of coloured cells: [{ head, items, icon }]. */
  grid({ title, cells, notes = '', transition, cols = 2 }) {
    const { W, H } = this, k = this.k;
    const els = this.header(title);
    const rows = Math.ceil(cells.length / cols), y0 = this.top + 4 * k, gap = 18 * k;
    const cw = (W - 128 * k - gap * (cols - 1)) / cols, ch = (H - y0 - 40 * k - gap * (rows - 1)) / rows;
    const parts = cells.map((cell, i) => {
      const x = 64 * k + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + gap);
      const kids = [
        shape('roundRect', x, y, cw, ch, { fill: this.card(), line: { color: this.acc(i), width: 2 }, adj: [0.06], name: `Cell ${i + 1}` }),
        shape('round1Rect', x, y, Math.min(cw * 0.6, 300 * k), 52 * k, { fill: this.acc(i), adj: [0.4], text: cell.head, max: 20, b: true, color: this.on(this.acc(i)), name: `Cell head ${i + 1}` }),
        text(x + 16 * k, y + 62 * k, cw - (cell.icon ? 110 : 32) * k, ch - 72 * k, cell.items, { max: 21, bullets: true, after: 4, bulletColor: this.acc(i), name: `Cell text ${i + 1}` }),
      ];
      if (cell.icon) kids.push(icon(cell.icon, x + cw - 84 * k, y + ch - 84 * k, 64 * k, this.acc(i), { opacity: 0.85, name: `Cell icon ${i + 1}` }));
      return group(kids, { name: `Quadrant ${i + 1}` });
    });
    els.push(...parts);
    const s = this.page({ elements: els, notes, layout: 'title-only', transition });
    return this.build(s, parts, 'zoom', { dur: 0.4 });
  }

  closing({ title, sub = '', contact = '', icon: ic = 'heart', notes = '', transition }) {
    const { W, H } = this, k = this.k;
    const els = [
      shape('rect', 0, 0, W, H, { fill: grad(135, 'theme:accent1', 'theme:accent2'), name: 'Backdrop' }),
      shape('ellipse', W - 380 * k, -140 * k, 520 * k, 520 * k, { fill: '#ffffff1a', bleed: true, name: 'Circle 1' }),
      shape('ellipse', -120 * k, H - 260 * k, 360 * k, 360 * k, { fill: '#ffffff14', bleed: true, name: 'Circle 2' }),
      icon(ic, W / 2 - 48 * k, 120 * k, 96 * k, this.on('theme:accent1'), { name: 'Icon' }),
      text(W * 0.1, 240 * k, W * 0.8, 150 * k, title, { size: 60, b: true, heading: true, color: this.on('theme:accent1'), align: 'center', vAlign: 'middle', textShadow: true, name: 'Title' }),
      text(W * 0.12, 400 * k, W * 0.76, 80 * k, sub, { max: 24, color: this.on('theme:accent1'), align: 'center', name: 'Subtitle' }),
      text(W * 0.12, 520 * k, W * 0.76, 90 * k, contact, { max: 18, color: this.on('theme:accent1'), align: 'center', name: 'Contact' }),
    ];
    const s = this.page({ elements: els, notes, layout: 'title', transition: transition || trans('fade', { dur: 1 }) });
    return this.build(s, [els[4], els[5]], 'zoom', { first: 'with' });
  }
}

/** Paragraph block with optional bold heading run. */
export const P = (textStr, o = {}) => ({ text: textStr, ...o });

// ── illustrations (no bundled pictures: scenes are drawn with shapes) ──

/**
 * A small drawn picture inside x, y, w, h: kind 'mountain' | 'sea' | 'night' | 'forest' |
 * 'field' | 'city' | 'placeholder'. Returns a group (all parts inside the box).
 */
export function scene(kind, x, y, w, h, o = {}) {
  const P = (fx, fy, fw, fh) => [x + fx * w, y + fy * h, fw * w, fh * h];
  const sq = (fx, fy, fw) => [x + fx * w, y + fy * h, fw * w, fw * w]; // square-ish part
  const kids = [];
  const sky = (c1, c2) => kids.push(shape('rect', x, y, w, h, { fill: grad(180, c1, c2), name: 'Sky' }));
  switch (kind) {
    case 'mountain':
      sky('#7dd3fc', '#e0f2fe');
      kids.push(shape('ellipse', ...sq(0.72, 0.1, 0.12), { fill: '#fde047', name: 'Sun' }));
      kids.push(shape('triangle', ...P(0.02, 0.3, 0.62, 0.58), { fill: '#64748b', name: 'Far mountain' }));
      kids.push(shape('triangle', ...P(0.36, 0.38, 0.6, 0.5), { fill: '#334155', name: 'Near mountain' }));
      kids.push(shape('triangle', ...P(0.2665, 0.3, 0.107, 0.1), { fill: '#f8fafc', name: 'Snow' }));
      kids.push(shape('rect', ...P(0, 0.82, 1, 0.18), { fill: '#4d7c0f', name: 'Ground' }));
      break;
    case 'sea':
      sky('#fb923c', '#fef3c7');
      kids.push(shape('ellipse', ...sq(0.42, 0.55 - (0.16 * w) / h / 2, 0.16), { fill: '#fde047', name: 'Sun' }));
      kids.push(shape('rect', ...P(0, 0.55, 1, 0.45), { fill: grad(180, '#0369a1', '#0c4a6e'), name: 'Sea' }));
      kids.push(shape('wave', ...P(0.1, 0.66, 0.3, 0.05), { fill: '#ffffff55', adj: [0.2], name: 'Wave 1' }));
      kids.push(shape('wave', ...P(0.55, 0.76, 0.32, 0.05), { fill: '#ffffff44', adj: [0.2], name: 'Wave 2' }));
      kids.push(shape('wave', ...P(0.25, 0.86, 0.36, 0.05), { fill: '#ffffff33', adj: [0.2], name: 'Wave 3' }));
      break;
    case 'night':
      sky('#0f172a', '#312e81');
      kids.push(shape('moon', ...P(0.78, 0.08, 0.07, Math.min(0.3, (0.14 * w) / h)), { fill: '#fef9c3', adj: [0.5], name: 'Moon' }));
      [[0.1, 0.12], [0.3, 0.2], [0.5, 0.08], [0.62, 0.26], [0.18, 0.32], [0.9, 0.4]].forEach(([fx, fy], i) => kids.push(shape('star5', ...sq(fx, fy, 0.025), { fill: '#fde68a', name: `Star ${i + 1}` })));
      [[0.04, 0.55, 0.14, 0.45], [0.2, 0.42, 0.12, 0.58], [0.34, 0.6, 0.16, 0.4], [0.52, 0.48, 0.12, 0.52], [0.66, 0.62, 0.14, 0.38], [0.82, 0.5, 0.14, 0.5]].forEach(([fx, fy, fw, fh], i) => {
        kids.push(shape('rect', ...P(fx, fy, fw, fh), { fill: '#1e293b', name: `Building ${i + 1}` }));
        for (let j = 0; j < 3; j++) kids.push(shape('rect', ...P(fx + fw * 0.25, fy + 0.06 + j * 0.1, fw * 0.18, 0.04), { fill: j % 2 ? '#fde68a' : '#facc15', name: `Window ${i + 1}-${j + 1}` }));
      });
      break;
    case 'forest':
      sky('#ecfccb', '#bef264');
      kids.push(shape('ellipse', ...sq(0.08, 0.08, 0.1), { fill: '#fef08a', name: 'Sun' }));
      [[0.06, 0.34, 0.2], [0.22, 0.24, 0.24], [0.44, 0.36, 0.2], [0.6, 0.2, 0.26], [0.8, 0.32, 0.18]].forEach(([fx, fy, fw], i) => {
        kids.push(shape('rect', ...P(fx + fw * 0.42, 0.78, fw * 0.16, 0.14), { fill: '#78350f', name: `Trunk ${i + 1}` }));
        kids.push(shape('triangle', ...P(fx, fy, fw, 0.8 - fy), { fill: i % 2 ? '#15803d' : '#166534', name: `Tree ${i + 1}` }));
      });
      kids.push(shape('rect', ...P(0, 0.9, 1, 0.1), { fill: '#3f6212', name: 'Ground' }));
      break;
    case 'field':
      sky('#bae6fd', '#f0f9ff');
      kids.push(shape('cloud', ...P(0.1, 0.1, 0.22, 0.14), { fill: '#ffffff', name: 'Cloud 1' }));
      kids.push(shape('cloud', ...P(0.6, 0.16, 0.18, 0.11), { fill: '#ffffffcc', name: 'Cloud 2' }));
      kids.push(shape('round2SameRect', ...P(0, 0.52, 0.7, 0.48), { fill: '#65a30d', adj: [0.5, 0], name: 'Hill 1' }));
      kids.push(shape('round2SameRect', ...P(0.4, 0.6, 0.6, 0.4), { fill: '#4d7c0f', adj: [0.5, 0], name: 'Hill 2' }));
      [[0.12, 0.8], [0.22, 0.88], [0.32, 0.76], [0.55, 0.86], [0.7, 0.8], [0.86, 0.9]].forEach(([fx, fy], i) => kids.push(shape('ellipse', ...sq(fx, fy, 0.022), { fill: ['#f472b6', '#facc15', '#ffffff'][i % 3], name: `Flower ${i + 1}` })));
      break;
    case 'city':
      sky('#93c5fd', '#dbeafe');
      kids.push(shape('cloud', ...P(0.62, 0.08, 0.2, 0.12), { fill: '#ffffff', name: 'Cloud' }));
      [[0.02, 0.46, 0.16, '#475569'], [0.18, 0.3, 0.14, '#64748b'], [0.32, 0.52, 0.18, '#334155'], [0.5, 0.22, 0.12, '#475569'], [0.62, 0.42, 0.18, '#64748b'], [0.8, 0.34, 0.18, '#334155']].forEach(([fx, fy, fw, c], i) => {
        kids.push(shape('rect', ...P(fx, fy, fw, 0.9 - fy), { fill: c, name: `Tower ${i + 1}` }));
        kids.push(shape('rect', ...P(fx + fw * 0.2, fy + 0.05, fw * 0.6, 0.02), { fill: '#bfdbfe', name: `Tower glass ${i + 1}` }));
      });
      kids.push(shape('rect', ...P(0, 0.9, 1, 0.1), { fill: '#1f2937', name: 'Road' }));
      [0.1, 0.44, 0.78].forEach((fx, i) => kids.push(shape('rect', ...P(fx, 0.945, 0.12, 0.012), { fill: '#facc15', name: `Lane ${i + 1}` })));
      break;
    default: { // placeholder for a picture
      kids.push(shape('rect', x, y, w, h, { fill: grad(135, o.dark ? '#ffffff22' : '#e5e7eb', o.dark ? '#ffffff0d' : '#f3f4f6'), line: { color: o.dark ? '#ffffff55' : '#9ca3af', width: 1.5, dash: 'dash' }, name: 'Picture placeholder' }));
      const s = Math.min(w, h) * 0.28;
      kids.push(icon('image', x + w / 2 - s / 2, y + h / 2 - s * 0.7, s, o.dark ? '#ffffffaa' : '#9ca3af', { name: 'Picture icon' }));
      if (o.caption && h > 90) kids.push(text(x + 8, y + h / 2 + s * 0.4, w - 16, Math.min(60, h / 2 - s * 0.4 - 4), o.caption, { max: 13, align: 'center', color: o.dark ? '#ffffffcc' : '#4b5563', name: 'Picture hint' }));
    }
  }
  return group(kids, { name: o.name || `Picture (${kind})` });
}

/** A simple drawn person: smiley head + body. s = head size. */
export function person(x, y, s, color = 'theme:accent1', o = {}) {
  return group([
    shape('roundRect', x - s * 0.15, y + s * 0.92, s * 1.3, s * 1.2, { fill: color, adj: [0.4], name: 'Body' }),
    shape('smileyFace', x, y, s, s, { fill: o.skin || '#ffd7b5', line: { color: '#3f2a1d', width: Math.max(1.5, s / 30) }, adj: [o.sad ? 0.2 : 0.8], name: 'Face' }),
    shape('round2SameRect', x + s * 0.08, y - s * 0.05, s * 0.84, s * 0.26, { fill: o.hair || '#3f2a1d', adj: [0.5, 0], name: 'Hair' }),
  ], { name: o.name || 'Person' });
}

// ── documents (letters, notices, certificates, newsletters) ──

/**
 * A letter page. o: { variant: 'band'|'rule'|'person', logo, org, orgSub, role, date, to,
 * subject, salutation, body: string[], closing, sign, stamp, footer }
 */
export function letterPage(d, o) {
  const { W, H } = d, m = Math.round(W * 0.09);
  const els = [];
  let y;
  if (o.variant === 'band') {
    els.push(shape('rect', 0, 0, W, 118, { fill: grad(90, 'theme:accent1', 'theme:accent2'), name: 'Letterhead' }));
    els.push(icon(o.logo || 'building', m, 30, 58, d.on('theme:accent1'), { name: 'Logo' }));
    els.push(text(m + 72, 24, W - 2 * m - 72, 42, o.org, { size: 24, b: true, heading: true, color: d.on('theme:accent1'), name: 'Organisation' }));
    els.push(text(m + 72, 66, W - 2 * m - 72, 30, o.orgSub || '', { max: 11, color: d.on('theme:accent1'), name: 'Organisation details' }));
    y = 150;
  } else if (o.variant === 'person') {
    els.push(shape('rect', 0, 0, 14, H, { fill: 'theme:accent1', name: 'Edge' }));
    els.push(text(m, 40, W * 0.55, 60, o.org, { size: 30, b: true, heading: true, color: 'theme:title', name: 'Name' }));
    els.push(text(m, 100, W * 0.55, 30, o.role || '', { max: 13, b: true, color: 'theme:accent1', name: 'Role' }));
    els.push(text(W - m - 260, 40, 260, 90, o.orgSub || '', { max: 10.5, align: 'right', color: 'theme:text', lh: 1.35, name: 'Contact' }));
    els.push(line(m, 140, W - m, 140, { color: 'theme:accent1', width: 2, name: 'Rule' }));
    y = 164;
  } else {
    els.push(shape('ellipse', m, 42, 56, 56, { fill: 'theme:accent1', name: 'Logo disc' }));
    els.push(icon(o.logo || 'building', m + 12, 54, 32, d.on('theme:accent1'), { name: 'Logo' }));
    els.push(text(m + 70, 40, W - 2 * m - 70, 36, o.org, { size: 20, b: true, heading: true, color: 'theme:title', name: 'Organisation' }));
    els.push(text(m + 70, 74, W - 2 * m - 70, 28, o.orgSub || '', { max: 10.5, color: 'theme:text', name: 'Organisation details' }));
    els.push(line(m, 118, W - m, 118, { color: 'theme:accent1', width: 2, name: 'Rule' }));
    y = 142;
  }
  els.push(text(W - m - 300, y, 300, 26, o.date, { max: 11.5, align: 'right', name: 'Date' }));
  els.push(text(m, y + 32, W * 0.55, 96, o.to, { max: 11.5, lh: 1.35, name: 'Recipient' }));
  els.push(text(m, y + 138, W - 2 * m, 34, o.subject, { max: 14, b: true, color: 'theme:title', name: 'Subject' }));
  els.push(line(m, y + 176, m + 80, y + 176, { color: 'theme:accent2', width: 3, name: 'Subject rule' }));
  const bodyTop = y + 192, bodyBottom = H - 280;
  els.push(text(m, bodyTop, W - 2 * m, bodyBottom - bodyTop, [o.salutation, ...o.body].filter((v) => v != null), { max: 13.5, after: 10, lh: 1.6, align: 'justify', name: 'Body' }));
  els.push(text(m, H - 268, W - 2 * m, 30, o.closing, { max: 12, name: 'Closing' }));
  els.push(line(m, H - 176, m + 220, H - 176, { color: 'theme:text', width: 1, name: 'Signature line' }));
  els.push(text(m, H - 170, W * 0.5, 64, o.sign, { max: 12, lh: 1.35, name: 'Signature' }));
  if (o.stamp) els.push(shape('ellipse', m + 236, H - 236, 76, 76, { fill: 'none', line: { color: '#c62828', width: 3 }, text: o.stamp, max: 13, b: true, color: '#c62828', rot: -8, name: 'Seal' }));
  els.push(shape('rect', 0, H - 56, W, 56, { fill: 'theme:accent1', opacity: 0.12, name: 'Footer band' }));
  els.push(text(m, H - 50, W - 2 * m, 44, o.footer || '', { max: 9.5, align: 'center', vAlign: 'middle', name: 'Footer' }));
  return d.page({ elements: els, notes: o.notes || '' });
}

/** Notice / announcement page. o: { kicker, title, icon, intro, facts: [[label, value]], body: string[], org, date, seal } */
export function noticePage(d, o) {
  const { W, H } = d, m = Math.round(W * 0.08);
  const els = [
    shape('rect', 0, 0, W, 300, { fill: grad(160, 'theme:accent1', 'theme:accent2'), name: 'Header' }),
    shape('ellipse', W - 260, -80, 340, 340, { fill: '#ffffff1f', bleed: true, name: 'Halo' }),
    icon(o.icon || 'megaphone', W - 200, 60, 140, '#ffffffd0', { name: 'Notice icon' }),
    shape('roundRect', m, 56, 150, 44, { fill: '#ffffff', adj: [0.5], text: o.kicker, size: 16, b: true, color: '#1a1a1a', name: 'Kicker' }),
    text(m, 116, W - 2 * m - 190, 150, o.title, { max: 36, b: true, heading: true, color: d.on('theme:accent1'), vAlign: 'middle', name: 'Title' }),
    text(m, 330, W - 2 * m, 120, o.intro, { max: 14, lh: 1.5, name: 'Intro' }),
  ];
  els.push(table(m, 466, W - 2 * m, o.facts, { header: false, cols: [1, 3], rowH: 46, size: 13, firstCol: true, banded: false, boldFirst: true, align: ['center', 'left'], name: 'Details' }));
  const by = 466 + o.facts.length * 46 + 30;
  els.push(text(m, by, W - 2 * m, H - by - 200, o.body, { max: 13, bullets: true, after: 6, lh: 1.45, bulletColor: 'theme:accent1', name: 'Details text' }));
  els.push(line(m, H - 180, W - m, H - 180, { color: 'theme:accent3', width: 1, dash: 'dash', name: 'Rule' }));
  els.push(text(m, H - 166, W - 2 * m, 30, o.date, { max: 13, align: 'center', name: 'Date' }));
  els.push(text(m, H - 128, W - 2 * m, 50, o.org, { max: 22, b: true, heading: true, align: 'center', color: 'theme:title', name: 'Organisation' }));
  if (o.seal) els.push(shape('ellipse', W / 2 + 150, H - 150, 72, 72, { fill: 'none', line: { color: '#c62828', width: 3 }, text: o.seal, max: 12, b: true, color: '#c62828', rot: 10, name: 'Seal' }));
  return d.page({ elements: els, notes: o.notes || '' });
}

/** Certificate (landscape). o: { title, sub, lead, name, body, date, signers: [[name, role]], seal, icon } */
export function certificatePage(d, o) {
  const { W, H } = d;
  const els = [
    shape('frame', 18, 18, W - 36, H - 36, { fill: grad(135, 'theme:accent1', 'theme:accent2'), adj: [0.03], name: 'Frame' }),
    shape('rect', 62, 62, W - 124, H - 124, { fill: 'none', line: { color: 'theme:accent1', width: 1.5 }, name: 'Inner rule' }),
    shape('rtTriangle', 62, 62, 120, 120, { fill: 'theme:accent1', opacity: 0.18, flipV: true, name: 'Corner TL' }),
    shape('rtTriangle', W - 182, H - 182, 120, 120, { fill: 'theme:accent1', opacity: 0.18, flipH: true, name: 'Corner BR' }),
    icon(o.icon || 'medal', W / 2 - 34, 86, 68, 'theme:accent1', { name: 'Emblem' }),
    text(120, 160, W - 240, 70, o.title, { max: 40, b: true, heading: true, color: 'theme:title', align: 'center', spacing: 3, vAlign: 'middle', name: 'Title' }),
    text(120, 228, W - 240, 32, o.sub || '', { max: 15, align: 'center', color: 'theme:accent1', b: true, spacing: 2, name: 'Subtitle' }),
    text(120, 272, W - 240, 34, o.lead, { max: 14, align: 'center', i: true, name: 'Lead' }),
    text(120, 308, W - 240, 80, o.name, { max: 44, b: true, align: 'center', vAlign: 'middle', heading: true, color: 'theme:title', name: 'Recipient' }),
    line(W / 2 - 240, 392, W / 2 + 240, 392, { color: 'theme:accent1', width: 1.5, name: 'Name rule' }),
    text(170, 404, W - 340, 104, o.body, { max: 15, align: 'center', lh: 1.45, name: 'Body' }),
    text(120, 512, W - 240, 30, o.date, { max: 13, align: 'center', name: 'Date' }),
  ];
  const sx = [W * 0.17, W * 0.83 - 240];
  (o.signers || []).slice(0, 2).forEach(([nm, role], i) => {
    els.push(line(sx[i], H - 168, sx[i] + 240, H - 168, { color: 'theme:text', width: 1, name: `Signature line ${i + 1}` }));
    els.push(text(sx[i], H - 162, 240, 60, [{ text: nm, b: true }, { text: role, rel: 0.85 }], { max: 13, align: 'center', name: `Signer ${i + 1}` }));
  });
  els.push(shape('ribbon2', W / 2 - 80, H - 132, 160, 52, { fill: 'theme:accent2', name: 'Ribbon' }));
  els.push(shape('star24', W / 2 - 62, H - 230, 124, 124, { fill: 'theme:accent1', adj: [0.4], text: o.seal || '★', max: 13, b: true, color: d.on('theme:accent1'), shadow: true, name: 'Seal' }));
  return d.page({ elements: els, notes: o.notes || '' });
}

/**
 * Newsletter (2 pages). o: { name, issue, lead: { title, body, picture }, articles: [{ title, body, icon }] (4),
 * events: [[date, what]], sideTitle, side: string[], footer }
 */
export function newsletterPages(d, o) {
  const { W, H } = d, m = 48;
  const t = d.t;
  const p1 = [
    shape('rect', 0, 0, W, 150, { fill: 'theme:accent1', name: 'Masthead' }),
    text(m, 22, W - 2 * m, 78, o.name, { max: 44, b: true, heading: true, color: d.on('theme:accent1'), name: 'Newsletter name' }),
    text(m, 100, W - 2 * m, 32, o.issue, { max: 12.5, color: d.on('theme:accent1'), spacing: 1, name: 'Issue' }),
    text(m, 166, W - 2 * m, 90, o.lead.title, { max: 26, b: true, heading: true, color: 'theme:title', vAlign: 'bottom', name: 'Lead title' }),
    scene(o.lead.picture || 'placeholder', m, 266, W - 2 * m, 260, { caption: t('사진을 넣으세요 (가로 사진 권장)', 'Add a photo (landscape works best)'), name: 'Lead picture' }),
    text(m, 540, W - 2 * m, 232, o.lead.body, { max: 11.5, lh: 1.5, columns: 2, align: 'justify', after: 6, name: 'Lead story' }),
  ];
  const cw = (W - 2 * m - 24) / 2;
  o.articles.slice(0, 2).forEach((a, i) => {
    const x = m + i * (cw + 24), y = 790;
    p1.push(group([
      shape('roundRect', x, y, cw, H - y - 60, { fill: d.card(), line: { color: d.acc(i + 1), width: 1.5 }, adj: [0.04], name: `Box ${i + 1}` }),
      icon(a.icon || 'info', x + 16, y + 18, 36, d.acc(i + 1), { name: `Box icon ${i + 1}` }),
      text(x + 60, y + 12, cw - 72, 48, a.title, { max: 15, b: true, color: 'theme:title', vAlign: 'middle', name: `Box title ${i + 1}` }),
      text(x + 16, y + 66, cw - 32, H - y - 136, a.body, { max: 11, lh: 1.45, name: `Box text ${i + 1}` }),
    ], { name: `Article ${i + 1}` }));
  });
  p1.push(text(m, H - 46, W - 2 * m, 32, o.footer, { max: 9.5, align: 'center', vAlign: 'middle', color: 'theme:text', name: 'Footer' }));
  d.page({ elements: p1 });
  const p2 = [
    shape('rect', 0, 0, W, 54, { fill: 'theme:accent1', name: 'Running head' }),
    text(m, 8, W - 2 * m, 38, `${o.name}  ·  ${o.issue}`, { max: 12, b: true, color: d.on('theme:accent1'), vAlign: 'middle', name: 'Running title' }),
  ];
  o.articles.slice(2, 4).forEach((a, i) => {
    const y = 80 + i * 250;
    p2.push(icon(a.icon || 'info', m, y + 4, 40, d.acc(i + 3), { name: `Story icon ${i + 1}` }));
    p2.push(text(m + 52, y, W - 2 * m - 52, 48, a.title, { max: 18, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: `Story title ${i + 1}` }));
    p2.push(text(m, y + 56, W - 2 * m, 180, a.body, { max: 11.5, lh: 1.5, columns: 2, align: 'justify', name: `Story ${i + 1}` }));
  });
  const ty = 590;
  p2.push(text(m, ty, cw + 80, 40, t('다가오는 일정', 'Upcoming events'), { size: 17, b: true, heading: true, color: 'theme:title', name: 'Events title' }));
  p2.push(table(m, ty + 46, cw + 80, [[t('날짜', 'Date'), t('내용', 'What')], ...o.events], { cols: [1, 2.4], rowH: 40, size: 12, on: d.on('theme:accent1'), align: ['center', 'left'], name: 'Events' }));
  const sx = m + cw + 104, sw = W - m - sx;
  p2.push(group([
    shape('roundRect', sx, ty, sw, H - ty - 70, { fill: 'theme:accent2', opacity: 0.16, adj: [0.06], name: 'Sidebar box' }),
    text(sx + 14, ty + 12, sw - 28, 40, o.sideTitle, { max: 15, b: true, color: 'theme:title', name: 'Sidebar title' }),
    text(sx + 14, ty + 56, sw - 28, H - ty - 140, o.side, { max: 11.5, bullets: true, after: 6, lh: 1.4, bulletColor: 'theme:accent2', name: 'Sidebar text' }),
  ], { name: 'Sidebar' }));
  p2.push(text(m, H - 46, W - 2 * m, 32, o.footer, { max: 9.5, align: 'center', vAlign: 'middle', name: 'Footer' }));
  d.page({ elements: p2 });
}

// ── creative slides (photo story, storyboard, mood board, comic) ──

/** Photo slide: picture = scene kind ('placeholder' for templates). layout 'full' | 'left' | 'trio'. */
Deck.prototype.photo = function photo({ title = '', caption = '', picture = 'placeholder', pictures, layout = 'left', notes = '', transition, hint }) {
  const { W, H } = this, k = this.k;
  const els = [];
  const ph = hint || this.t('사진을 넣으세요', 'Add a photo');
  let pic, cap;
  if (layout === 'full') {
    pic = scene(picture, 0, 0, W, H, { caption: ph, name: 'Photo' });
    els.push(pic);
    els.push(shape('rect', 0, H - 190 * k, W, 190 * k, { fill: grad(180, '#00000000', '#000000b0'), name: 'Shade' }));
    cap = text(64 * k, H - 170 * k, W - 128 * k, 140 * k, [{ text: title, b: true, rel: 1.5 }, { text: caption }], { max: 22, color: '#ffffff', vAlign: 'bottom', textShadow: true, name: 'Caption' });
    els.push(cap);
  } else if (layout === 'trio') {
    els.push(...this.header(title));
    const list = pictures || [picture, picture, picture];
    const gap = 20 * k, pw = (W - 128 * k - 2 * gap) / 3, y = this.top + 4 * k, phh = H - y - 150 * k;
    const caps = Array.isArray(caption) ? caption : [caption, '', ''];
    list.slice(0, 3).forEach((kind, i) => {
      const x = 64 * k + i * (pw + gap);
      const g = group([
        shape('rect', x - 8 * k, y - 8 * k, pw + 16 * k, phh + 16 * k, { fill: '#ffffff', shadow: { color: '#00000033', blur: 12, dx: 0, dy: 5 }, rot: (i - 1) * 1.5, name: `Mat ${i + 1}` }),
        scene(kind, x, y, pw, phh, { caption: ph, name: `Photo ${i + 1}` }),
        text(x, y + phh + 20 * k, pw, 110 * k, caps[i] || '', { max: 17, align: 'center', name: `Photo caption ${i + 1}` }),
      ], { name: `Photo card ${i + 1}` });
      els.push(g);
    });
    pic = els[els.length - 3]; cap = els[els.length - 1];
  } else {
    pic = scene(picture, 48 * k, 48 * k, W * 0.58, H - 96 * k, { caption: ph, name: 'Photo' });
    els.push(shape('rect', 40 * k, 40 * k, W * 0.58 + 16 * k, H - 80 * k, { fill: '#ffffff', shadow: true, name: 'Photo mat' }), pic);
    els.push(text(W * 0.58 + 96 * k, 90 * k, W * 0.42 - 150 * k, 150 * k, title, { max: 36, b: true, heading: true, color: 'theme:title', vAlign: 'bottom', name: 'Title' }));
    els.push(shape('rect', W * 0.58 + 104 * k, 252 * k, 60 * k, 5 * k, { fill: 'theme:accent1', name: 'Rule' }));
    cap = text(W * 0.58 + 96 * k, 276 * k, W * 0.42 - 150 * k, H - 340 * k, caption, { max: 20, lh: 1.45, name: 'Story' });
    els.push(cap);
  }
  const s = this.page({ elements: els, notes, layout: 'picture-caption', transition: transition || trans('dissolve', { dur: 1 }) });
  if (this.animate && pic && cap) { s.animations.push(anim(pic, 'zoom', { start: 'with', dur: 1.2 })); s.animations.push(anim(cap, 'fade', { start: 'after' })); }
  return s;
};

/** Storyboard: frames [{ picture, shot, desc }] (3 per slide). */
Deck.prototype.storyboard = function storyboard({ title, frames, start = 1, notes = '', transition }) {
  const { W, H } = this, k = this.k;
  const els = this.header(title);
  const n = frames.length, gap = 40 * k, fw = (W - 128 * k - gap * (n - 1)) / n, fh = fw * 9 / 16, y = this.top + 30 * k;
  frames.forEach((f, i) => {
    const x = 64 * k + i * (fw + gap);
    els.push(group([
      shape('snip1Rect', x, y - 26 * k, 64 * k, 26 * k, { fill: 'theme:accent1', adj: [0.3], text: `#${start + i}`, size: 12, b: true, color: this.on('theme:accent1'), name: `Frame tag ${i + 1}` }),
      shape('rect', x, y, fw, fh, { fill: 'none', line: { color: 'theme:text', width: 2 }, name: `Frame border ${i + 1}` }),
      scene(f.picture || 'placeholder', x + 4 * k, y + 4 * k, fw - 8 * k, fh - 8 * k, { caption: this.t('장면 스케치', 'Scene sketch'), dark: this.dark, name: `Frame ${i + 1}` }),
      text(x, y + fh + 10 * k, fw, 34 * k, f.shot, { max: 15, b: true, color: 'theme:accent1', name: `Shot ${i + 1}` }),
      text(x, y + fh + 46 * k, fw, H - y - fh - 96 * k, f.desc, { max: 16, lh: 1.35, name: `Action ${i + 1}` }),
    ], { name: `Storyboard frame ${i + 1}` }));
    if (i < n - 1) els.push(line(x + fw + 6 * k, y + fh / 2, x + fw + gap - 6 * k, y + fh / 2, { color: 'theme:accent2', width: 3, tail: 'triangle', name: `Cut ${i + 1}` }));
  });
  return this.page({ elements: els, notes, layout: 'title-only', transition });
};

/** Mood board: swatches [hex], words [string], pictures [kind] (3), quote. */
Deck.prototype.moodboard = function moodboard({ title, swatches, words, pictures, quote = '', notes = '', transition }) {
  const { W, H } = this, k = this.k;
  const els = [];
  els.push(text(56 * k, 30 * k, W * 0.5, 70 * k, title, { max: 34, b: true, heading: true, color: 'theme:title', name: 'Title' }));
  const pk = pictures || ['placeholder', 'placeholder', 'placeholder'];
  els.push(scene(pk[0], 56 * k, 112 * k, 470 * k, 330 * k, { caption: this.t('대표 이미지', 'Key image'), name: 'Image 1' }));
  els.push(scene(pk[1], 546 * k, 112 * k, 300 * k, 200 * k, { caption: this.t('질감', 'Texture'), name: 'Image 2' }));
  els.push(scene(pk[2], 546 * k, 330 * k, 300 * k, 330 * k, { caption: this.t('분위기', 'Atmosphere'), name: 'Image 3' }));
  els.push(shape('foldedCorner', 56 * k, 462 * k, 470 * k, 198 * k, { fill: 'theme:accent1', text: quote, max: 24, i: true, heading: true, color: this.on('theme:accent1'), name: 'Quote card', rot: -1.5 }));
  // swatches
  const sx = 870 * k, sw = W - sx - 56 * k;
  swatches.slice(0, 5).forEach((c, i) => {
    els.push(shape('rect', sx, 112 * k + i * 62 * k, 70 * k, 52 * k, { fill: c, line: { color: '#00000022', width: 1 }, name: `Swatch ${i + 1}` }));
    els.push(text(sx + 80 * k, 112 * k + i * 62 * k, sw - 80 * k, 52 * k, c.toUpperCase(), { size: 14, vAlign: 'middle', font: 'Consolas, monospace', name: `Swatch code ${i + 1}` }));
  });
  els.push(text(sx, 430 * k, sw, 230 * k, words.map((w2, i) => ({ text: w2, rel: [1.5, 1, 1.25, 0.9, 1.1][i % 5], b: i % 2 === 0, color: this.acc(i) })), { max: 24, heading: true, lh: 1.15, name: 'Keywords' }));
  return this.page({ elements: els, notes, layout: 'blank', transition: transition || trans('fade') });
};

/** Comic strip: panels [{ bg, people: [{ x(0..1), color, sad, hair }], say: [{ text, x(0..1), right }], caption }] (2..4). */
Deck.prototype.comic = function comic({ title, panels, notes = '', transition }) {
  const { W, H } = this, k = this.k;
  const els = [];
  els.push(text(48 * k, 20 * k, W - 96 * k, 60 * k, title, { max: 30, b: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', name: 'Title' }));
  const n = panels.length, gap = 18 * k, pw = (W - 96 * k - gap * (n - 1)) / n, y = 92 * k, phh = H - y - 40 * k;
  panels.forEach((p, i) => {
    const x = 48 * k + i * (pw + gap);
    const kids = [];
    if (p.bg && p.bg !== 'plain') kids.push(scene(p.bg, x, y, pw, phh, { name: `Panel ${i + 1} background` }));
    else kids.push(shape('rect', x, y, pw, phh, { fill: grad(180, '#fefce8', '#fde68a'), name: `Panel ${i + 1} background` }));
    const s = Math.min(pw * 0.26, 110 * k);
    (p.people || []).forEach((pp, j) => kids.push(person(x + pp.x * (pw - s * 1.3) + s * 0.15, y + phh - s * 2.2, s, pp.color || this.acc(j), { sad: pp.sad, hair: pp.hair, name: `Character ${i + 1}-${j + 1}` })));
    (p.say || []).forEach((b, j) => {
      const bw = pw * 0.62, bh = phh * 0.26;
      const bx = x + 10 * k + (b.x ?? (j % 2 ? 0.36 : 0.02)) * (pw - 20 * k - bw) / 0.38 * 0.38;
      const by = y + 16 * k + j * (bh + 14 * k);
      kids.push(shape(b.think ? 'cloudCallout' : 'wedgeEllipseCallout', Math.min(bx, x + pw - bw - 10 * k), by, bw, bh, { fill: '#ffffff', line: { color: '#111827', width: 2 }, adj: [b.right ? 0.62 : 0.3, 0.62], text: b.text, max: 18, b: true, color: '#111827', name: `Balloon ${i + 1}-${j + 1}` }));
    });
    if (p.caption) kids.push(shape('rect', x, y, pw * 0.7, 34 * k, { fill: '#fef08a', line: { color: '#111827', width: 2 }, text: p.caption, max: 13, b: true, color: '#111827', align: 'left', name: `Caption ${i + 1}` }));
    kids.push(shape('rect', x, y, pw, phh, { fill: 'none', line: { color: '#111827', width: 4 }, name: `Panel ${i + 1} border` }));
    els.push(group(kids, { name: `Panel ${i + 1}` }));
  });
  const s = this.page({ elements: els, notes, layout: 'blank', transition: transition || trans('push') });
  if (this.animate) els.slice(1).forEach((g, i) => s.animations.push(anim(g, 'wipe', { start: i ? 'after' : 'click', dir: 'left', dur: 0.6 })));
  return s;
};

// ── posters ──

/** Portrait event poster. o: { kicker, title, sub, picture, info: [[icon, text]], org, cta } */
export function posterEvent(d, o) {
  const { W, H } = d;
  const on = d.on('theme:accent1');
  const els = [
    shape('ellipse', W - 420, -220, 700, 700, { fill: '#ffffff1a', bleed: true, name: 'Circle 1' }),
    shape('ellipse', -260, 520, 560, 560, { fill: '#ffffff12', bleed: true, name: 'Circle 2' }),
    shape('donut', W - 300, 760, 220, 220, { fill: '#ffffff26', adj: [0.12], name: 'Ring' }),
    shape('roundRect', 80, 90, 320, 60, { fill: '#ffffff', adj: [0.5], text: o.kicker, max: 20, b: true, color: '#1a1a1a', name: 'Kicker' }),
    text(80, 180, W - 160, 470, o.title, { max: 110, b: true, heading: true, color: on, lh: 1.02, vAlign: 'bottom', textShadow: true, name: 'Headline' }),
    shape('rect', 88, 676, 160, 10, { fill: on, name: 'Rule' }),
    text(80, 704, W - 160, 150, o.sub, { max: 34, color: on, lh: 1.3, name: 'Subhead' }),
    scene(o.picture || 'placeholder', 80, 880, W - 160, 330, { caption: d.t('행사 사진이나 그림을 넣으세요', 'Add an event photo or artwork'), dark: true, name: 'Poster picture' }),
  ];
  const cw = (W - 160) / o.info.length;
  o.info.forEach(([ic, tx], i) => {
    els.push(icon(ic, 80 + i * cw, 1246, 44, on, { name: `Info icon ${i + 1}` }));
    els.push(text(80 + i * cw + 54, 1236, cw - 64, 70, tx, { max: 20, b: true, color: on, vAlign: 'middle', name: `Info ${i + 1}` }));
  });
  els.push(shape('rect', 0, H - 170, W, 170, { fill: '#00000040', name: 'Footer band' }));
  els.push(text(80, H - 150, W * 0.5, 130, o.org, { max: 20, color: on, vAlign: 'middle', name: 'Organiser' }));
  els.push(shape('roundRect', W - 420, H - 130, 340, 90, { fill: 'theme:accent3', adj: [0.5], text: o.cta, max: 24, b: true, color: d.on('theme:accent3'), shadow: true, name: 'Call to action' }));
  return d.page({ elements: els, bg: grad(160, 'theme:accent1', 'theme:accent2'), hideMaster: true, notes: o.notes || '' });
}

/** Landscape sale poster. o: { kicker, big, bigSub, title, items: [{ name, price, was, icon }], period, place, cta } */
export function posterSale(d, o) {
  const { W, H } = d;
  const lw = W * 0.42;
  const els = [
    shape('rect', 0, 0, lw, H, { fill: grad(150, 'theme:accent1', 'theme:accent4'), name: 'Left panel' }),
    shape('irregularSeal1', 40, 150, lw - 80, lw - 80, { fill: 'theme:accent3', rot: -8, shadow: true, name: 'Burst' }),
    text(80, 330, lw - 160, 230, o.big, { max: 150, b: true, heading: true, color: d.on('theme:accent3'), align: 'center', vAlign: 'middle', rot: -8, name: 'Discount' }),
    text(80, 540, lw - 160, 90, o.bigSub, { max: 54, b: true, heading: true, color: d.on('theme:accent3'), align: 'center', spacing: 6, rot: -8, name: 'Sale word' }),
    text(60, 60, lw - 120, 70, o.kicker, { max: 26, b: true, color: d.on('theme:accent1'), spacing: 3, name: 'Kicker' }),
    text(60, H - 190, lw - 120, 130, o.period, { max: 30, b: true, color: d.on('theme:accent1'), lh: 1.25, name: 'Period' }),
    text(lw + 70, 60, W - lw - 140, 170, o.title, { max: 60, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Headline' }),
  ];
  const gx = lw + 70, gw = W - lw - 140, cw = (gw - 30) / 2, chh = 250;
  o.items.slice(0, 4).forEach((it, i) => {
    const x = gx + (i % 2) * (cw + 30), y = 260 + Math.floor(i / 2) * (chh + 26);
    els.push(group([
      shape('roundRect', x, y, cw, chh, { fill: d.card(), line: d.cardLine(), adj: [0.08], shadow: { color: '#0000001f', blur: 14, dx: 0, dy: 5 }, name: `Item card ${i + 1}` }),
      shape('ellipse', x + 24, y + 30, 110, 110, { fill: d.acc(i), opacity: 0.18, name: `Item disc ${i + 1}` }),
      icon(it.icon || 'tag', x + 44, y + 50, 70, d.acc(i), { name: `Item icon ${i + 1}` }),
      text(x + 150, y + 26, cw - 170, 70, it.name, { max: 24, b: true, color: 'theme:title', vAlign: 'middle', name: `Item name ${i + 1}` }),
      text(x + 150, y + 100, cw - 170, 40, it.was || '', { max: 18, color: 'theme:text', name: `Old price ${i + 1}`, runsStrike: true }),
      text(x + 150, y + 140, cw - 170, 70, it.price, { max: 36, b: true, heading: true, color: d.acc(i), name: `Price ${i + 1}` }),
    ], { name: `Item ${i + 1}` }));
  });
  els.push(icon('map-pin', gx, H - 150, 40, 'theme:accent1', { name: 'Place icon' }));
  els.push(text(gx + 50, H - 160, gw - 400, 70, o.place, { max: 20, vAlign: 'middle', name: 'Place' }));
  els.push(shape('roundRect', W - 70 - 330, H - 170, 330, 96, { fill: 'theme:accent1', adj: [0.5], text: o.cta, max: 26, b: true, color: d.on('theme:accent1'), shadow: true, name: 'Call to action' }));
  // strike-through old prices
  for (const e of els) if (e.type === 'group') for (const c of e.children) if (c.name?.startsWith('Old price')) for (const p of c.text.paragraphs) for (const r of p.runs) r.s = true;
  return d.page({ elements: els, hideMaster: true, notes: o.notes || '' });
}

/** Academic conference poster (A3 portrait). o: { title, authors, affil, intro, methods: [s,s,s], methodsText, results, chart, table, conclusion, refs, contact } */
export function posterAcademic(d, o) {
  const { W, H } = d, m = 40, t = d.t;
  const els = [
    shape('rect', 0, 0, W, 250, { fill: grad(90, 'theme:accent1', 'theme:accent2'), name: 'Header band' }),
    shape('ellipse', m, 50, 150, 150, { fill: '#ffffff', name: 'Logo disc' }),
    icon(o.icon || 'flask', m + 35, 85, 80, d.c('theme:accent1'), { name: 'Logo' }),
    text(m + 180, 30, W - 2 * m - 180, 120, o.title, { max: 40, b: true, heading: true, color: d.on('theme:accent1'), vAlign: 'middle', lh: 1.1, name: 'Poster title' }),
    text(m + 180, 154, W - 2 * m - 180, 40, o.authors, { max: 18, b: true, color: d.on('theme:accent1'), name: 'Authors' }),
    text(m + 180, 194, W - 2 * m - 180, 40, o.affil, { max: 14, color: d.on('theme:accent1'), name: 'Affiliation' }),
  ];
  const colW = (W - 2 * m - 30) / 2, c1 = m, c2 = m + colW + 30;
  const box = (x, y, w, h, head, i, extra = []) => group([
    shape('rect', x, y, w, h, { fill: d.card(), line: { color: d.acc(i), width: 2 }, name: `Section ${head}` }),
    shape('rect', x, y, w, 50, { fill: d.acc(i), text: head, max: 20, b: true, color: d.on(d.acc(i)), align: 'left', name: `Section head ${head}` }),
    ...extra,
  ], { name: `Section ${i + 1}` });
  // column 1
  els.push(box(c1, 280, colW, 360, o.heads?.[0] || t('1. 서론', '1. Introduction'), 0, [
    text(c1 + 14, 340, colW - 28, 290, o.intro, { max: 14, lh: 1.45, align: 'justify', name: 'Introduction text' }),
  ]));
  const ms = o.methods || ['', '', ''];
  const sw = (colW - 28 - 2 * 30) / 3;
  els.push(box(c1, 664, colW, 420, o.heads?.[1] || t('2. 방법', '2. Methods'), 1, [
    ...ms.map((s, i) => shape('flowChartProcess', c1 + 14 + i * (sw + 30), 730, sw, 100, { fill: d.acc(i + 1), text: s, max: 15, b: true, color: d.on(d.acc(i + 1)), name: `Method step ${i + 1}` })),
    ...ms.slice(0, -1).map((s, i) => line(c1 + 14 + i * (sw + 30) + sw + 3, 780, c1 + 14 + (i + 1) * (sw + 30) - 3, 780, { color: 'theme:text', width: 2.5, tail: 'triangle', name: `Method arrow ${i + 1}` })),
    text(c1 + 14, 846, colW - 28, 226, o.methodsText, { max: 14, lh: 1.45, align: 'justify', name: 'Methods text' }),
  ]));
  // column 2
  els.push(box(c2, 280, colW, 470, o.heads?.[2] || t('3. 결과', '3. Results'), 2, [
    chart(c2 + 10, 340, colW - 20, 280, o.chart, { name: 'Results chart' }),
    text(c2 + 14, 630, colW - 28, 110, o.results, { max: 14, lh: 1.4, name: 'Results text' }),
  ]));
  els.push(box(c2, 774, colW, 310, o.heads?.[3] || t('4. 비교', '4. Comparison'), 3, [
    table(c2 + 14, 838, colW - 28, o.table, { rowH: 44, size: 13, on: d.on('theme:accent1'), name: 'Results table' }),
  ]));
  // full width
  els.push(box(m, 1108, W - 2 * m, 250, o.heads?.[4] || t('5. 결론', '5. Conclusion'), 4, [
    text(m + 14, 1166, W - 2 * m - 28, 182, o.conclusion, { max: 16, bullets: true, after: 4, lh: 1.4, bulletColor: 'theme:accent1', name: 'Conclusion text' }),
  ]));
  els.push(text(m, 1376, W - 2 * m - 200, 150, [{ text: t('참고문헌', 'References'), b: true }, ...o.refs.map((r) => ({ text: r, rel: 0.9 }))], { max: 12, lh: 1.35, name: 'References' }));
  els.push(shape('rect', W - m - 170, 1380, 170, 170, { fill: '#ffffff', line: { color: 'theme:text', width: 2 }, name: 'QR box' }));
  els.push(icon('grid', W - m - 150, 1400, 130, '#111827', { name: 'QR placeholder' }));
  els.push(shape('rect', 0, H - 40, W, 40, { fill: 'theme:accent1', text: o.contact, max: 13, color: d.on('theme:accent1'), name: 'Contact bar' }));
  return d.page({ elements: els, hideMaster: true, notes: o.notes || '' });
}

/** Concert poster (portrait, dark). o: { kicker, title, sub, lineup: [s], date, time, venue, price, cta } */
export function posterConcert(d, o) {
  const { W, H } = d;
  const els = [];
  [0, 1, 2, 3].forEach((i) => els.push(shape('parallelogram', -200 + i * 330, -100, 260, H + 200, { fill: d.acc(i), opacity: 0.16 + i * 0.04, adj: [0.6], bleed: true, name: `Stripe ${i + 1}` })));
  els.push(shape('ellipse', W / 2 - 330, 140, 660, 660, { fill: rgrad('theme:accent1', '#00000000'), opacity: 0.7, name: 'Spotlight' }));
  els.push(icon(o.icon || 'music', W / 2 - 150, 280, 300, '#ffffff', { opacity: 0.92, name: 'Music icon' }));
  els.push(text(80, 80, W - 160, 60, o.kicker, { max: 26, b: true, color: 'theme:accent1', spacing: 8, align: 'center', caps: true, name: 'Kicker' }));
  els.push(text(60, 820, W - 120, 260, o.title, { max: 120, b: true, heading: true, color: '#ffffff', align: 'center', vAlign: 'middle', lh: 1, textShadow: true, name: 'Headline' }));
  els.push(text(80, 1080, W - 160, 70, o.sub, { max: 30, color: 'theme:accent2', align: 'center', i: true, name: 'Subhead' }));
  els.push(line(W / 2 - 200, 1170, W / 2 + 200, 1170, { color: '#ffffff', width: 2, head: 'diamond', tail: 'diamond', name: 'Divider' }));
  els.push(text(80, 1190, W - 160, 120, o.lineup.join('  ·  '), { max: 28, b: true, color: '#ffffff', align: 'center', vAlign: 'middle', caps: true, name: 'Line-up' }));
  els.push(shape('rect', 0, H - 200, W, 200, { fill: '#000000a0', name: 'Info band' }));
  els.push(shape('ellipse', 70, H - 186, 170, 170, { fill: 'theme:accent1', text: o.date, max: 30, b: true, color: d.on('theme:accent1'), lh: 1, name: 'Date badge' }));
  els.push(text(270, H - 180, W - 600, 160, [o.time, o.venue, o.price], { max: 22, color: '#ffffff', lh: 1.35, vAlign: 'middle', name: 'Details' }));
  els.push(shape('roundRect', W - 310, H - 140, 240, 80, { fill: 'theme:accent2', adj: [0.5], text: o.cta, max: 24, b: true, color: d.on('theme:accent2'), name: 'Tickets' }));
  return d.page({ elements: els, bg: grad(180, '#07071a', '#1b1037'), hideMaster: true, notes: o.notes || '' });
}

/** Landscape campaign poster. o: { kicker, slogan, sub, icon, facts: [{ value, label }], cta, org } */
export function posterCampaign(d, o) {
  const { W, H } = d;
  const els = [
    shape('ellipse', -180, 120, 760, 760, { fill: 'theme:accent1', opacity: 0.16, bleed: true, name: 'Big disc' }),
    shape('ellipse', 80, 260, 480, 480, { fill: grad(135, 'theme:accent1', 'theme:accent2'), shadow: true, name: 'Disc' }),
    icon(o.icon || 'earth', 170, 350, 300, d.on('theme:accent1'), { name: 'Campaign icon' }),
    text(640, 90, W - 720, 50, o.kicker, { max: 24, b: true, color: 'theme:accent1', spacing: 4, caps: true, name: 'Kicker' }),
    text(640, 150, W - 720, 330, o.slogan, { max: 84, b: true, heading: true, color: 'theme:title', lh: 1.05, vAlign: 'middle', name: 'Slogan' }),
    text(640, 490, W - 720, 110, o.sub, { max: 26, color: 'theme:text', lh: 1.35, name: 'Subhead' }),
  ];
  const fw = (W - 720 - 40) / 3;
  o.facts.slice(0, 3).forEach((f, i) => {
    const x = 640 + i * (fw + 20);
    els.push(group([
      shape('roundRect', x, 630, fw, 190, { fill: d.acc(i), adj: [0.1], name: `Fact card ${i + 1}` }),
      text(x + 10, 642, fw - 20, 90, f.value, { max: 50, b: true, heading: true, color: d.on(d.acc(i)), align: 'center', vAlign: 'middle', name: `Fact value ${i + 1}` }),
      text(x + 14, 734, fw - 28, 76, f.label, { max: 18, color: d.on(d.acc(i)), align: 'center', name: `Fact label ${i + 1}` }),
    ], { name: `Fact ${i + 1}` }));
  });
  els.push(shape('roundRect', 640, 870, 440, 100, { fill: 'theme:title', adj: [0.5], text: o.cta, max: 28, b: true, color: d.on('theme:title'), shadow: true, name: 'Call to action' }));
  els.push(text(1110, 870, W - 1110 - 80, 100, o.org, { max: 18, vAlign: 'middle', align: 'right', name: 'Organiser' }));
  return d.page({ elements: els, hideMaster: true, notes: o.notes || '' });
}

// ── cards ──

/** New Year card (연하장), card-landscape. o: { greet, year, sub, message: string[], from, seal } — 2 pages. */
export function cardNewYear(d, o) {
  const { W, H } = d;
  const front = [
    shape('rect', 26, 26, W - 52, H - 52, { fill: 'none', line: { color: '#b08d3c', width: 2 }, name: 'Gold frame' }),
    shape('rect', 36, 36, W - 72, H - 72, { fill: 'none', line: { color: '#b08d3c', width: 0.75 }, name: 'Inner frame' }),
    shape('ellipse', W - 330, 80, 220, 220, { fill: rgrad('#ef4444', '#b91c1c'), shadow: { color: '#b91c1c55', blur: 30, dx: 0, dy: 0 }, name: 'Rising sun' }),
    shape('cloud', W - 430, 230, 230, 90, { fill: '#ffffffd9', name: 'Cloud 1' }),
    shape('cloud', 90, 120, 180, 70, { fill: '#ffffffb0', name: 'Cloud 2' }),
    shape('triangle', 40, H - 330, 520, 290, { fill: grad(180, '#1e3a8a', '#0f2557'), name: 'Mountain 1' }),
    shape('triangle', 360, H - 260, 520, 220, { fill: grad(180, '#0f766e', '#134e4a'), name: 'Mountain 2' }),
    shape('triangle', 640, H - 300, 370, 260, { fill: grad(180, '#334155', '#1e293b'), name: 'Mountain 3' }),
    shape('triangle', 236, H - 330, 128, 72, { fill: '#f8fafc', name: 'Snow cap' }),
    shape('wave', 36, H - 90, W - 72, 54, { fill: '#b91c1c', adj: [0.15], name: 'Red wave' }),
    text(90, 250, 560, 180, o.greet, { max: 76, b: true, heading: true, color: 'theme:title', vAlign: 'middle', spacing: 4, name: 'Greeting' }),
    text(96, 420, 480, 60, o.sub, { max: 22, color: 'theme:text', name: 'Subtitle' }),
    shape('rect', W - 220, H - 250, 140, 110, { fill: '#b91c1c', rot: 4, text: o.year, max: 26, b: true, color: '#ffffff', shadow: true, name: 'Year seal' }),
  ];
  const s1 = d.page({ elements: front, notes: o.notes || '' });
  const inside = [
    shape('rect', 26, 26, W - 52, H - 52, { fill: 'none', line: { color: '#b08d3c', width: 2 }, name: 'Gold frame' }),
    shape('ellipse', 70, 70, 90, 90, { fill: '#b91c1c', name: 'Sun' }),
    shape('cloud', 120, 110, 130, 50, { fill: '#ffffffd9', name: 'Cloud' }),
    text(300, 80, W - 380, 70, o.insideTitle || o.greet, { max: 30, b: true, heading: true, color: 'theme:title', vAlign: 'middle', name: 'Inside title' }),
    text(120, 200, W - 240, 380, o.message, { max: 18, lh: 1.7, after: 6, name: 'Message' }),
    line(W - 420, H - 150, W - 120, H - 150, { color: '#b08d3c', width: 1, name: 'Sign rule' }),
    text(W - 420, H - 140, 300, 70, o.from, { max: 18, align: 'right', b: true, name: 'From' }),
  ];
  for (let i = 0; i < 9; i++) inside.push(line(120, 250 + i * 40, W - 120, 250 + i * 40, { color: '#b08d3c33', width: 1, name: `Writing line ${i + 1}` }));
  // keep writing lines behind the message text
  const msg = inside.splice(4, 1)[0];
  inside.push(msg);
  d.page({ elements: inside });
  return s1;
}

/** Birthday card (card-portrait). o: { title, name, sub, message: string[], from } */
export function cardBirthday(d, o) {
  const { W, H } = d;
  const els = [];
  const balloons = [[90, 150, 'theme:accent1'], [230, 90, 'theme:accent2'], [W - 260, 120, 'theme:accent3'], [W - 140, 200, 'theme:accent5']];
  balloons.forEach(([x, y, c], i) => {
    els.push(line(x + 55, y + 150, x + 55 + (i % 2 ? -20 : 20), y + 330, { color: '#94a3b8', width: 1.5, kind: 'curved', name: `String ${i + 1}` }));
    els.push(shape('ellipse', x, y, 110, 150, { fill: c, shadow: { color: '#00000026', blur: 10, dx: 3, dy: 6 }, name: `Balloon ${i + 1}` }));
    els.push(shape('ellipse', x + 24, y + 22, 22, 34, { fill: '#ffffff66', rot: 25, name: `Shine ${i + 1}` }));
  });
  const conf = [[60, 520], [180, 600], [640, 520], [560, 620], [110, 760], [650, 760], [320, 80], [450, 40], [380, 640]];
  conf.forEach(([x, y], i) => els.push(shape(i % 3 ? 'rect' : 'star5', x, y, i % 3 ? 26 : 30, i % 3 ? 12 : 30, { fill: d.acc(i), rot: i * 37, name: `Confetti ${i + 1}` })));
  els.push(text(60, 380, W - 120, 220, o.title, { max: 70, b: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', lh: 1.05, name: 'Greeting' }));
  els.push(text(80, 610, W - 160, 70, o.name, { max: 36, b: true, color: 'theme:accent1', align: 'center', name: 'Name' }));
  // cake
  const cx = W / 2;
  els.push(group([
    shape('roundRect', cx - 200, 890, 400, 120, { fill: 'theme:accent1', adj: [0.15], name: 'Cake bottom' }),
    shape('roundRect', cx - 150, 800, 300, 100, { fill: 'theme:accent2', adj: [0.15], name: 'Cake top' }),
    shape('wave', cx - 150, 800, 300, 34, { fill: '#ffffff', adj: [0.2], name: 'Icing' }),
    shape('wave', cx - 200, 890, 400, 34, { fill: '#ffffff', adj: [0.2], name: 'Icing 2' }),
    ...[-80, 0, 80].flatMap((dx, i) => [
      shape('rect', cx + dx - 7, 740, 14, 60, { fill: d.acc(i + 2), name: `Candle ${i + 1}` }),
      shape('teardrop', cx + dx - 11, 708, 22, 30, { fill: '#f59e0b', rot: -45, name: `Flame ${i + 1}` }),
    ]),
  ], { name: 'Cake' }));
  const s = d.page({ elements: els, notes: o.notes || '' });
  d.page({
    elements: [
      shape('rect', 40, 40, W - 80, H - 80, { fill: 'none', line: { color: 'theme:accent1', width: 2, dash: 'dash' }, name: 'Border' }),
      icon('gift', W / 2 - 50, 90, 100, 'theme:accent1', { name: 'Gift' }),
      text(80, 220, W - 160, 80, o.sub, { max: 32, b: true, heading: true, color: 'theme:title', align: 'center', name: 'Inside title' }),
      text(90, 320, W - 180, 520, o.message, { max: 24, lh: 1.6, after: 10, align: 'center', name: 'Message' }),
      text(90, H - 200, W - 180, 80, o.from, { max: 20, b: true, align: 'center', color: 'theme:accent1', name: 'From' }),
    ],
  });
  return s;
}

/** Wedding invitation (card-portrait). o: { kicker, names: [a, b], and, date, time, venue, address, message, rsvp, map } */
export function cardWedding(d, o) {
  const { W, H } = d;
  const leaf = (x, y, r, c, n) => shape('teardrop', x, y, 46, 70, { fill: c, rot: r, adj: [1], name: n });
  const els = [
    shape('rect', 30, 30, W - 60, H - 60, { fill: 'none', line: { color: 'theme:accent1', width: 1.5 }, name: 'Frame' }),
    shape('rect', 42, 42, W - 84, H - 84, { fill: 'none', line: { color: 'theme:accent1', width: 0.75 }, name: 'Inner frame' }),
    leaf(80, 70, 135, 'theme:accent3', 'Leaf 1'), leaf(130, 60, 160, 'theme:accent1', 'Leaf 2'), leaf(60, 130, 110, 'theme:accent4', 'Leaf 3'),
    leaf(W - 130, H - 140, -45, 'theme:accent3', 'Leaf 4'), leaf(W - 180, H - 130, -20, 'theme:accent1', 'Leaf 5'), leaf(W - 110, H - 200, -70, 'theme:accent4', 'Leaf 6'),
    shape('ellipse', W / 2 - 100, 140, 120, 120, { fill: 'none', line: { color: 'theme:accent2', width: 6 }, name: 'Ring 1' }),
    shape('ellipse', W / 2 - 20, 140, 120, 120, { fill: 'none', line: { color: 'theme:accent1', width: 6 }, name: 'Ring 2' }),
    shape('heart', W / 2 - 18, 106, 36, 32, { fill: 'theme:accent1', name: 'Heart' }),
    text(80, 300, W - 160, 50, o.kicker, { max: 20, color: 'theme:text', align: 'center', spacing: 3, caps: true, name: 'Kicker' }),
    text(60, 360, W - 120, 110, o.names[0], { max: 50, b: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', name: 'Name 1' }),
    text(60, 470, W - 120, 60, o.and || '&', { size: 34, i: true, heading: true, color: 'theme:accent1', align: 'center', vAlign: 'middle', name: 'And' }),
    text(60, 530, W - 120, 110, o.names[1], { max: 50, b: true, heading: true, color: 'theme:title', align: 'center', vAlign: 'middle', name: 'Name 2' }),
    line(W / 2 - 120, 670, W / 2 + 120, 670, { color: 'theme:accent1', width: 1.5, head: 'diamond', tail: 'diamond', name: 'Divider' }),
    text(80, 700, W - 160, 60, o.date, { max: 26, b: true, color: 'theme:title', align: 'center', name: 'Date' }),
    text(80, 760, W - 160, 44, o.time, { max: 20, align: 'center', name: 'Time' }),
    icon('map-pin', W / 2 - 18, 820, 36, 'theme:accent1', { name: 'Pin' }),
    text(80, 862, W - 160, 90, [o.venue, { text: o.address, rel: 0.8 }], { max: 20, align: 'center', name: 'Venue' }),
  ];
  const s = d.page({ elements: els, notes: o.notes || '' });
  // page 2: message + map + RSVP
  const mx = 90, my = 520, mw = W - 180, mh = 300;
  d.page({
    elements: [
      shape('rect', 30, 30, W - 60, H - 60, { fill: 'none', line: { color: 'theme:accent1', width: 1.5 }, name: 'Frame' }),
      text(80, 80, W - 160, 60, o.inviteTitle || d.t('초대합니다', 'You are invited'), { max: 30, b: true, heading: true, color: 'theme:title', align: 'center', name: 'Inside title' }),
      text(90, 160, W - 180, 330, o.message, { max: 22, lh: 1.7, align: 'center', name: 'Message' }),
      group([
        shape('rect', mx, my, mw, mh, { fill: '#eef2e6', line: { color: '#00000022', width: 1 }, name: 'Map' }),
        shape('rect', mx, my + 120, mw, 26, { fill: '#ffffff', name: 'Road 1' }),
        shape('rect', mx + 220, my, 26, mh, { fill: '#ffffff', name: 'Road 2' }),
        shape('rect', mx + 300, my + 190, 160, 80, { fill: '#c7e3b5', name: 'Park' }),
        shape('roundRect', mx + 270, my + 40, 120, 66, { fill: 'theme:accent1', adj: [0.2], text: d.t('예식장', 'Venue'), size: 14, b: true, color: d.on('theme:accent1'), name: 'Venue block' }),
        icon('map-pin', mx + 312, my + 2, 40, '#dc2626', { name: 'Map pin' }),
        icon('train', mx + 30, my + 170, 40, '#475569', { name: 'Station' }),
        text(mx + 76, my + 168, 140, 50, o.map || '', { max: 13, vAlign: 'middle', color: '#334155', name: 'Station label' }),
      ], { name: 'Map sketch' }),
      text(80, 850, W - 160, 120, o.rsvp, { max: 17, align: 'center', lh: 1.4, name: 'RSVP' }),
    ],
  });
  return s;
}

/** Thank-you postcard (postcard). o: { title, sub, message: string[], from, to: [lines] } */
export function cardThanks(d, o) {
  const { W, H } = d;
  const half = W / 2;
  const els = [
    shape('rect', 0, 0, half, H, { fill: grad(160, 'theme:accent1', 'theme:accent2'), name: 'Art panel' }),
  ];
  // bouquet
  const fl = [[150, 380, 'theme:accent3'], [270, 330, '#ffffff'], [390, 390, 'theme:accent4'], [220, 450, 'theme:accent5'], [340, 470, 'theme:accent6']];
  els.push(line(270, 520, 230, 690, { color: '#166534', width: 5, name: 'Stem 1' }), line(270, 520, 280, 700, { color: '#166534', width: 5, name: 'Stem 2' }), line(280, 520, 330, 690, { color: '#166534', width: 5, name: 'Stem 3' }));
  fl.forEach(([x, y, c], i) => {
    for (let p = 0; p < 6; p++) {
      const a = (p * Math.PI) / 3;
      els.push(shape('ellipse', x + Math.cos(a) * 34 - 26, y + Math.sin(a) * 34 - 26, 52, 52, { fill: c, opacity: 0.92, name: `Petal ${i + 1}-${p + 1}` }));
    }
    els.push(shape('ellipse', x - 22, y - 22, 44, 44, { fill: '#fde047', name: `Flower center ${i + 1}` }));
  });
  els.push(shape('trapezoid', 200, 600, 160, 110, { fill: '#ffffffd0', adj: [0.25], flipV: true, name: 'Wrap' }));
  els.push(text(50, 50, half - 100, 170, o.title, { max: 70, b: true, heading: true, color: d.on('theme:accent1'), lh: 1, name: 'Greeting' }));
  els.push(text(54, 220, half - 100, 60, o.sub, { max: 22, color: d.on('theme:accent1'), name: 'Subtitle' }));
  // back side
  els.push(line(half + 320, 80, half + 320, H - 80, { color: '#00000030', width: 1, name: 'Divider' }));
  els.push(text(half + 40, 70, 260, H - 160, o.message, { max: 15, lh: 1.6, after: 6, name: 'Message' }));
  els.push(text(half + 40, H - 120, 260, 60, o.from, { max: 16, b: true, color: 'theme:accent1', name: 'From' }));
  els.push(shape('plaque', W - 160, 60, 110, 130, { fill: 'theme:accent1', opacity: 0.12, line: { color: 'theme:accent1', width: 2, dash: 'dot' }, name: 'Stamp' }));
  els.push(icon('heart', W - 135, 95, 60, 'theme:accent1', { name: 'Stamp heart' }));
  for (let i = 0; i < 4; i++) els.push(line(half + 350, 360 + i * 70, W - 50, 360 + i * 70, { color: '#00000040', width: 1, name: `Address line ${i + 1}` }));
  els.push(text(half + 350, 300, W - half - 400, 260, o.to, { max: 17, lh: 2.6, name: 'Address' }));
  return d.page({ elements: els, hideMaster: true, notes: o.notes || '' });
}

/** Christmas card (card-landscape). o: { title, sub, message: string[], from } — 2 pages. */
export function cardChristmas(d, o) {
  const { W, H } = d;
  const tx = 700, base = H - 120;
  const els = [
    shape('rect', 0, H - 130, W, 130, { fill: grad(180, '#ffffff', '#e2e8f0'), name: 'Snow ground' }),
    shape('rect', tx - 22, base - 50, 44, 60, { fill: '#78350f', name: 'Trunk' }),
    shape('triangle', tx - 200, base - 230, 400, 190, { fill: '#166534', name: 'Tree 1' }),
    shape('triangle', tx - 160, base - 370, 320, 180, { fill: '#15803d', name: 'Tree 2' }),
    shape('triangle', tx - 120, base - 490, 240, 160, { fill: '#16a34a', name: 'Tree 3' }),
    shape('star5', tx - 40, base - 540, 80, 76, { fill: '#fbbf24', shadow: { color: '#fbbf24aa', blur: 18, dx: 0, dy: 0 }, name: 'Star' }),
  ];
  [[-80, -120, '#dc2626'], [60, -90, '#fbbf24'], [-20, -230, '#60a5fa'], [70, -260, '#dc2626'], [-60, -330, '#fbbf24'], [20, -400, '#f472b6'], [-130, -80, '#60a5fa'], [130, -70, '#f472b6']]
    .forEach(([dx, dy, c], i) => els.push(shape('ellipse', tx + dx - 14, base + dy - 14, 28, 28, { fill: c, line: { color: '#ffffff', width: 2 }, name: `Ornament ${i + 1}` })));
  [[90, 60], [260, 140], [480, 50], [930, 90], [980, 300], [860, 200], [300, 230], [420, 260]].forEach(([x, y], i) => els.push(icon('snowflake', x, y, 30 + (i % 3) * 12, '#ffffffcc', { name: `Snowflake ${i + 1}` })));
  els.push(text(70, 330, 470, 180, o.title, { max: 64, b: true, heading: true, color: 'theme:title', vAlign: 'middle', lh: 1.05, name: 'Greeting' }));
  els.push(text(74, 520, 440, 70, o.sub, { max: 22, color: 'theme:text', name: 'Subtitle' }));
  els.push(shape('roundRect', W - 270, H - 110, 200, 60, { fill: '#dc2626', adj: [0.5], text: o.year || '2026', max: 22, b: true, color: '#ffffff', name: 'Gift tag' }));
  const s = d.page({ elements: els, notes: o.notes || '' });
  d.page({
    elements: [
      shape('rect', 0, 0, W, 90, { fill: '#dc2626', name: 'Top band' }),
      ...[0, 1, 2, 3, 4, 5, 6].map((i) => icon('snowflake', 60 + i * 150, 22, 46, '#ffffffaa', { name: `Band flake ${i + 1}` })),
      text(100, 130, W - 200, 70, o.insideTitle || o.title, { max: 34, b: true, heading: true, color: 'theme:title', align: 'center', name: 'Inside title' }),
      text(130, 220, W - 260, 340, o.message, { max: 24, lh: 1.6, after: 8, align: 'center', name: 'Message' }),
      text(130, H - 160, W - 260, 70, o.from, { max: 20, b: true, align: 'center', color: 'theme:accent2', name: 'From' }),
    ],
  });
  return s;
}

// ── infographic (tall page) ──

/** o: { title, sub, stats: [{ value, label, icon }], chartTitle, chart, steps: [{ head, body }], tip, source } */
export function infographic(d, o) {
  const { W, H } = d, m = 44, t = d.t;
  const els = [
    shape('rect', 0, 0, W, 300, { fill: grad(150, 'theme:accent1', 'theme:accent2'), name: 'Header' }),
    shape('ellipse', W - 220, -60, 300, 300, { fill: '#ffffff1f', bleed: true, name: 'Header circle' }),
    icon(o.icon || 'chart-pie', m, 40, 64, d.on('theme:accent1'), { name: 'Header icon' }),
    text(m, 110, W - 2 * m, 120, o.title, { max: 40, b: true, heading: true, color: d.on('theme:accent1'), vAlign: 'middle', lh: 1.1, name: 'Title' }),
    text(m, 228, W - 2 * m, 60, o.sub, { max: 17, color: d.on('theme:accent1'), name: 'Subtitle' }),
  ];
  const n = o.stats.length, sw = (W - 2 * m - (n - 1) * 16) / n;
  o.stats.forEach((s, i) => {
    const x = m + i * (sw + 16);
    els.push(group([
      shape('ellipse', x + sw / 2 - 40, 330, 80, 80, { fill: d.acc(i), name: `Stat disc ${i + 1}` }),
      icon(s.icon || 'star', x + sw / 2 - 22, 350, 44, d.on(d.acc(i)), { name: `Stat icon ${i + 1}` }),
      text(x, 420, sw, 64, s.value, { max: 34, b: true, heading: true, color: d.acc(i), align: 'center', vAlign: 'middle', name: `Stat value ${i + 1}` }),
      text(x, 484, sw, 70, s.label, { max: 14, align: 'center', name: `Stat label ${i + 1}` }),
    ], { name: `Stat ${i + 1}` }));
  });
  els.push(text(m, 580, W - 2 * m, 44, o.chartTitle, { max: 20, b: true, color: 'theme:title', name: 'Chart title' }));
  els.push(chart(m, 628, W - 2 * m, 240, o.chart, { name: 'Chart' }));
  els.push(text(m, 880, W - 2 * m, 44, o.stepsTitle || t('이렇게 해 보세요', 'How to do it'), { max: 20, b: true, color: 'theme:title', name: 'Steps title' }));
  const stepH = Math.min(80, (H - 930 - 150) / o.steps.length), nb = Math.min(44, stepH - 8);
  o.steps.forEach((s, i) => {
    const y = 930 + i * stepH;
    els.push(shape('hexagon', m, y + 2, nb, nb, { fill: d.acc(i + 2), text: String(i + 1), size: 18, b: true, color: d.on(d.acc(i + 2)), name: `Step number ${i + 1}` }));
    if (i < o.steps.length - 1) els.push(line(m + nb / 2, y + nb + 4, m + nb / 2, y + stepH, { color: d.acc(i + 2), width: 2, dash: 'dot', name: `Step link ${i + 1}` }));
    els.push(text(m + 64, y, W - 2 * m - 64, stepH, [{ text: s.head, b: true, color: 'theme:title' }, { text: s.body, rel: 0.85 }], { max: 14, name: `Step ${i + 1}` }));
  });
  els.push(shape('roundRect', m, H - 140, W - 2 * m, 84, { fill: 'theme:accent1', opacity: 0.14, adj: [0.2], name: 'Tip box' }));
  els.push(icon('lightbulb', m + 16, H - 122, 48, 'theme:accent1', { name: 'Tip icon' }));
  els.push(text(m + 76, H - 136, W - 2 * m - 90, 76, o.tip, { max: 14, vAlign: 'middle', name: 'Tip' }));
  els.push(text(m, H - 48, W - 2 * m, 36, o.source, { max: 10, color: 'theme:text', i: true, vAlign: 'middle', name: 'Source' }));
  return d.page({ elements: els, hideMaster: true, notes: o.notes || '' });
}

// ── quiz ──

/** Quiz question (+ optional morph reveal slide). o: { num, q, options: [4], answer (0..3), explain } */
Deck.prototype.quiz = function quiz({ num = 1, q, options, answer = 0, explain = '', reveal = true, notes = '' }) {
  const { W, H } = this, k = this.k;
  const labels = ['A', 'B', 'C', 'D'];
  const els = [
    shape('flowChartTerminator', 64 * k, 40 * k, 150 * k, 56 * k, { fill: 'theme:accent1', text: `Q${num}`, size: 24, b: true, color: this.on('theme:accent1'), name: 'Question number' }),
    shape('roundRect', 64 * k, 112 * k, W - 128 * k, 190 * k, { fill: this.card(), line: { color: 'theme:accent1', width: 3 }, adj: [0.12], shadow: this.dark ? undefined : true, text: q, max: 34, b: true, color: 'theme:title', name: 'Question' }),
  ];
  const gap = 28 * k, ow = (W - 128 * k - gap) / 2, oh = (H - 340 * k - gap - 40 * k) / 2;
  const opts = options.map((op, i) => {
    const x = 64 * k + (i % 2) * (ow + gap), y = 330 * k + Math.floor(i / 2) * (oh + gap);
    return shape('roundRect', x, y, ow, oh, { fill: this.acc(i), adj: [0.2], text: `${labels[i]}.  ${op}`, max: 26, b: true, color: this.on(this.acc(i)), align: 'left', name: `Option ${labels[i]}` });
  });
  els.push(...opts);
  const s = this.page({ elements: els, notes, layout: 'blank', transition: trans('zoom', { dur: 0.6 }) });
  if (this.animate) opts.forEach((o2, i) => s.animations.push(anim(o2, 'pop', { start: i ? 'after' : 'click', dur: 0.3 })));
  if (!reveal) return s;
  return this.transform(s, (by, c) => {
    labels.forEach((l, i) => {
      const e = by[`Option ${l}`];
      if (i === answer) { e.shadow = { color: '#00000055', blur: 18, dx: 0, dy: 8 }; e.line = { color: '#ffffff', width: 5, dash: 'solid', head: 'none', tail: 'none' }; }
      else { e.opacity = 0.28; }
    });
    const a = by[`Option ${labels[answer]}`];
    c.elements.push(shape('ellipse', a.x + a.w - 70 * k, a.y - 24 * k, 84 * k, 84 * k, { fill: '#16a34a', line: { color: '#ffffff', width: 4 }, name: 'Correct badge' }));
    c.elements.push(icon('check', a.x + a.w - 50 * k, a.y - 4 * k, 44 * k, '#ffffff', { name: 'Correct mark' }));
    if (explain) {
      by.Question.text = makeBody(explain, by.Question.w - 20, by.Question.h - 12, { align: 'center', vAlign: 'middle', max: 26, color: 'theme:title' });
    }
  }, { notes: explain });
};
