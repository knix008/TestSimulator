// Letters as wide as their font has them. Some fonts (the old ones with letters drawn in dots for small
// sizes) are set by the browser in whole pixels: a letter of 12.67 pixels takes 13, one of 14.67 takes 15,
// and a line holds a letter or two less than on paper. The letters of such a text get the difference as
// spacing. Documents of the .hwp kind besides set bold letters as wide as the plain ones of their font.
// What was found stands in data-lw (the text's whole letter spacing in pixels), which is never
// saved, and in rules of the page's own (view.widthSheet).

import { shown } from './fragments.js';
import { widthOf } from './fontnames.js';
import { measuredFont } from './format.js';

export const WIDTH = 'data-lw';
const BLOCK = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, pre, td, th, blockquote, figcaption, div';
const DRAWN = '[data-cw], [data-frag]';
const LEAVE = '.math, svg, .sheet-number, [data-px~="oneline"], [data-cx*=\'"squeeze":true\'] > *';
/** How much wider or narrower than the font says: by font and letter, in pixels. */
const tables = new Map();
const known = new WeakMap();
let canvas = null;

const kind = (c) => (/[\uac00-\ud7a3]/.test(c) ? '가' : /[\u3400-\u9fff]/.test(c) ? '大' : c);
const fontOf = (cs, plain) => `${cs.fontStyle}|${cs.fontWeight}|${cs.fontSize}|${cs.fontFamily}|${plain && Number(cs.fontWeight) >= 600 ? 400 : cs.fontWeight}`;

// (A space that does not break — a page has every second one of a row as such — is as wide as any.)
/** Measures the letters `wanted` ([font key, letter]) all in one go. */
function measure(host, wanted, zoom) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;letter-spacing:0;word-spacing:0;line-height:1;font-kerning:none;';
  const spans = wanted.map(([key, letter]) => {
    const [style, weight, size, family] = key.split('|');
    const span = document.createElement('span');
    // (In the page's own rules a space would be half a letter: none of them here.)
    span.style.cssText = `position:absolute;letter-spacing:0 !important;word-spacing:0 !important;font-style:${style};font-weight:${weight};font-size:${size};font-family:${family}`;
    span.textContent = letter.repeat(16);
    probe.append(span);
    return span;
  });
  host.append(probe);
  // (Before its first layout the page has no width: the zoom tells the same.)
  const scale = host.offsetWidth ? host.getBoundingClientRect().width / host.offsetWidth || 1 : zoom || 1;
  const found = spans.map((s) => s.getBoundingClientRect().width / 16 / scale);
  probe.remove();
  canvas ??= document.createElement('canvas').getContext('2d');
  wanted.forEach(([key, letter], i) => {
    const [style, , size, family, weight] = key.split('|');
    canvas.font = `${style} ${weight} 200px ${family}`;
    const name = family.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
    const told = measuredFont(name.toLowerCase()) ? 0 : widthOf(name, letter);
    const right = (told || canvas.measureText(letter === '\u00a0' ? ' ' : letter).width / 200) * parseFloat(size);
    tables.get(key).set(letter, right > 0 && found[i] > 0 ? right - found[i] : 0);
  });
}

/** Gives the text of `roots` the spacing it needs; `scope` selects the page stack they are in. */
export function trueWidths(view, roots, scope) {
  if (view.doc?.page?.vertical || view.doc?.page?.manuscript) { clear(view, roots); return; }
  // (Nothing can be measured while the page is not shown: it is laid out again when it is.)
  if (!shown(view.stack)) return;
  const plain = Boolean(view.doc?.look?.x?.halfSpaces);
  const texts = new Map();
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data) continue;
      let owner = n.parentElement;
      while (owner !== root && owner.matches(DRAWN)) owner = owner.parentElement;
      texts.set(owner, (texts.get(owner) ?? '') + n.data);
    }
  }
  const work = [];
  for (const [el, text] of texts) if (!el.closest(LEAVE)) work.push({ el, text, font: fontOf(getComputedStyle(el), plain) });
  // Fonts not met yet: a few letters tell whether they are set so.
  const fresh = [...new Set(work.map((w) => w.font))].filter((f) => !tables.has(f));
  for (const f of fresh) tables.set(f, new Map());
  if (fresh.length) measure(view.stack, fresh.flatMap((f) => ['가', '0', 'n', 'A', '\u00a0'].map((c) => [f, c])), view.zoom);
  for (const f of fresh) if ([...tables.get(f).values()].every((d) => Math.abs(d) < 0.03)) tables.get(f).even = true;
  const missing = new Map();
  for (const w of work) {
    const table = tables.get(w.font);
    if (table.even) continue;
    for (const c of new Set([...w.text].map(kind))) if (!table.has(c) && !/[\n\r\t\u200b]/.test(c)) missing.set(`${w.font}\n${c}`, [w.font, c]);
  }
  if (missing.size) measure(view.stack, [...missing.values()], view.zoom);
  const marked = new Map();
  for (const w of work) {
    const table = tables.get(w.font);
    const was = known.get(w.el);
    if (was && was.text === w.text && was.font === w.font) { w.off = was.off; } else {
      let sum = 0;
      let count = 0;
      if (!table.even) for (const c of w.text) { const d = table.get(kind(c)); if (d !== undefined) { sum += d; count += 1; } }
      w.off = count ? Math.round((sum / count) * 100) / 100 : 0;
      known.set(w.el, { text: w.text, font: w.font, off: w.off });
    }
    if (w.off) marked.set(w.el, w.off);
  }
  const used = new Set();
  // (Read before anything is written: styles read between writes are worked out anew each time.)
  if (marked.size) for (const w of work) w.own = spacingOf(w.el);
  for (const w of work) {
    // (A text in one that has some gets its own anew.)
    let value = '';
    if (w.off || (marked.size && w.el.parentElement?.closest(`[${WIDTH}]`)) || (marked.size && inMarked(w.el, marked))) value = String(Math.round(((w.own ?? spacingOf(w.el)) + w.off) * 100) / 100);
    if (value) used.add(value);
    if ((w.el.getAttribute(WIDTH) ?? '') !== value) { if (value) w.el.setAttribute(WIDTH, value); else w.el.removeAttribute(WIDTH); }
    w.done = true;
  }
  const kept = new Set(work.map((w) => w.el));
  for (const root of roots) for (const el of root.querySelectorAll(`[${WIDTH}]`)) if (!kept.has(el)) el.removeAttribute(WIDTH);
  view.widths ??= new Set();
  const sizeWas = view.widths.size;
  for (const v of used) view.widths.add(v);
  if (view.widths.size !== sizeWas || !view.widthSheet.textContent.includes(scope)) view.widthSheet.textContent = [...view.widths].sort().map((v) => `${scope} [${WIDTH}="${v}"] { letter-spacing: ${v}px !important; }`).join('\n');
}

function inMarked(el, marked) {
  for (let p = el.parentElement; p && !p.matches('.doc-body, .doc-notes, .sheet'); p = p.parentElement) { if (marked.has(p)) return true; if (p.matches(BLOCK)) break; }
  return false;
}

/** The letter spacing a text has by itself (px): its own, or what it stands in. */
export function spacingOf(el) {
  for (let p = el; p && !p.matches('.doc-body, .doc-notes, .sheet-part'); p = p.parentElement) {
    const own = p.style?.letterSpacing;
    if (own) {
      const v = parseFloat(own) || 0;
      return own.endsWith('pt') ? (v * 96) / 72 : own.endsWith('em') ? v * (parseFloat(getComputedStyle(p).fontSize) || 16) : v;
    }
  }
  return 0;
}

function clear(view, roots) {
  for (const root of roots) for (const el of root.querySelectorAll(`[${WIDTH}]`)) el.removeAttribute(WIDTH);
}
