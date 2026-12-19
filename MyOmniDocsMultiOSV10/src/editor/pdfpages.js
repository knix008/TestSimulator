// A document as a PDF made in the page itself, for where there is no print-to-file (the browser's
// mail merge): the document is laid out on pages out of sight, as the editor shows it, and what
// stands on them is written down for the PDF core (pdf.compose) — every word where it is, as text in
// its own font, embedded; lines, colours, pictures, links and bookmarks. What has no letters of its
// own (equations, drawn shapes) is a picture, with its text behind it so it is found too.
import { DocView } from './docview.js';
import { bulletPicture, OUTLINE, outlineLevel } from './numbers.js';
import { pdfFonts } from './pdffonts.js';
import { effectOf, enclosed, paintEffect, paperLines, rubyNote, verticalMark, verticalText } from './pdfplus.js';
import { boxLook, tableLook, cellLook, changed, pictured, proofMark, shapeDrawn, turnedText } from './pdfobjects.js';
import { moreOf } from './picturelook.js';

const K = 0.75; // layout px → points
const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
/** Scripts whose letters change with their neighbours or run from the right: drawn as pictures, with their text. */
const SHAPED = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/;

const round = (v) => Math.round(v * 100) / 100;
const base64Of = (url) => url.slice(url.indexOf(',') + 1);

/** "rgb(1, 2, 3)" / "rgba(…, 0.5)" → { color: "#010203", alpha } (null: nothing to see). */
function colorOf(css) {
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
  if (m) {
    const alpha = m[4] === undefined ? 1 : Number(m[4]);
    if (alpha <= 0) return null;
    return { color: `#${[m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, '0')).join('')}`, alpha };
  }
  if (!css || css === 'transparent') return null;
  // Any other notation (color(srgb …), oklab …): the canvas says what it looks like.
  const g = scratch();
  g.clearRect(0, 0, 1, 1);
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
  return a ? { color: `#${[r, gr, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`, alpha: a / 255 } : null;
}

let pad = null;
const scratch = () => (pad ??= Object.assign(document.createElement('canvas'), { width: 4, height: 4 }).getContext('2d', { willReadFrequently: true }));

const metrics = new Map();
/** How high a font's letters reach over and under the line they stand on (px), as the browser lays them out. */
function metricsOf(font) {
  if (!metrics.has(font)) {
    const g = scratch();
    g.font = font;
    const m = g.measureText('x');
    metrics.set(font, { up: Math.round(m.fontBoundingBoxAscent), down: Math.round(m.fontBoundingBoxDescent) });
  }
  return metrics.get(font);
}
const widthIn = (font, text) => { const g = scratch(); g.font = font; return g.measureText(text).width; };

const roman = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
const letters = (n, set) => { let s = ''; while (n > 0) { n -= 1; s = set[n % set.length] + s; n = Math.floor(n / set.length); } return s; };
const HANGUL = [...'가나다라마바사아자차카타파하'];
const ALPHA = [...'abcdefghijklmnopqrstuvwxyz'];

/** The text of a list item's mark (null: it is a drawn one — a dot, a ring, a square — or none). */
function markText(type, n) {
  if (/^["']/.test(type)) return type.slice(1, -1);
  switch (type) {
    case 'decimal': return `${n}. `;
    case 'decimal-leading-zero': return `${String(n).padStart(2, '0')}. `;
    case 'lower-alpha': case 'lower-latin': return `${letters(n, ALPHA)}. `;
    case 'upper-alpha': case 'upper-latin': return `${letters(n, ALPHA).toUpperCase()}. `;
    case 'lower-roman': return `${roman(n)}. `;
    case 'upper-roman': return `${roman(n).toUpperCase()}. `;
    case 'hangul': return `${letters(n, HANGUL)}. `;
    default: return null;
  }
}

/** An element as it looks, on a canvas (for equations, drawn shapes and changed pictures). */
async function drawn(el, { hideText = false, scale = 3 } = {}) {
  const r = el.getBoundingClientRect();
  const w = Math.max(1, Math.ceil(r.width));
  const h = Math.max(1, Math.ceil(r.height));
  const copy = el.cloneNode(true);
  if (el.localName === 'math') {
    // An equation sets itself: only its letters and colour are said (a size on its parts would move them).
    const cs = getComputedStyle(el);
    copy.setAttribute('style', `display:${cs.display};margin:0;font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};color:${cs.color};line-height:normal`);
    return picked(copy, w, h, scale, 4);
  }
  const from = [el, ...el.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((node, i) => {
    const cs = getComputedStyle(node);
    let css = '';
    for (const name of cs) if (!/^(-webkit-locale|-webkit-user|user-select|cursor|caret|transition|animation|position$|left$|top$|right$|bottom$|inset|margin|float$)/.test(name) || i) css += `${name}:${cs.getPropertyValue(name)};`;
    if (!i) css += 'position:static;margin:0;float:none;';
    if (hideText) css += 'color:transparent;text-decoration:none;-webkit-text-fill-color:transparent;';
    to[i].setAttribute('style', css);
  });
  return picked(copy, w, h, scale);
}

/** The element as a picture of w × h px (`pad`: room around it, for what reaches over its edge). */
async function picked(copy, width, height, scale, pad = 0) {
  const w = width + pad * 2;
  const h = height + pad * 2;
  const markup = new XMLSerializer().serializeToString(copy);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:${w}px;height:${h}px;padding:${pad}px;line-height:0;overflow:visible">${markup}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  g.drawImage(img, 0, 0);
  return { data: base64Of(canvas.toDataURL('image/png')), kind: 'png', w, h, pad };
}

/** A page colour that goes over into another, as a picture. */
function shadeOf(pages, css, p) {
  const colors = css.match(/rgba?\([^)]*\)/g) ?? [];
  if (colors.length < 2) return null;
  return pages.image(`shade|${css}`, () => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [4, Math.round(p.height)];
    const g = canvas.getContext('2d');
    const fill = g.createLinearGradient(0, 0, 0, canvas.height);
    colors.forEach((c, i) => fill.addColorStop(i / (colors.length - 1), c));
    g.fillStyle = fill;
    g.fillRect(0, 0, 4, canvas.height);
    return { data: base64Of(canvas.toDataURL('image/png')), kind: 'png' };
  });
}

/** The picture behind the text of a page, laid as it is there (filling, fitting, in tiles …). */
async function backOf(pages, el, p) {
  const cs = getComputedStyle(el);
  const src = /url\("([^"]+)"\)/.exec(cs.backgroundImage)?.[1];
  if (!src) return null;
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { return null; }
  return pages.image(`back|${src.length}|${src.slice(-60)}|${cs.backgroundSize}|${cs.backgroundRepeat}|${p.width}x${p.height}`, () => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [Math.round(p.width * 2), Math.round(p.height * 2)];
    const g = canvas.getContext('2d');
    g.scale(2, 2);
    const [w, h] = [img.naturalWidth || p.width, img.naturalHeight || p.height];
    if (/^(repeat|repeat repeat)$/.test(cs.backgroundRepeat)) for (let y = 0; y < p.height; y += h) for (let x = 0; x < p.width; x += w) g.drawImage(img, x, y, w, h);
    else {
      const k = cs.backgroundSize === 'cover' ? Math.max(p.width / w, p.height / h) : cs.backgroundSize === 'contain' ? Math.min(p.width / w, p.height / h) : 1;
      const [a, b] = cs.backgroundSize === '100% 100%' ? [p.width, p.height] : [w * k, h * k];
      g.drawImage(img, (p.width - a) / 2, (p.height - b) / 2, a, b);
    }
    return { data: base64Of(canvas.toDataURL('image/png')), kind: 'png' };
  });
}

/** What stands on the pages of `view`, for pdf.compose. */
class Pages {
  constructor(view) {
    this.view = view;
    this.origin = view.stack.getBoundingClientRect();
    this.pages = view.boxes.map((b) => ({ width: round(b.p.width * K), height: round(b.p.height * K), layers: [[], [], []], links: [] }));
    this.images = [];
    this.imageAt = new Map();
    this.fonts = [];
    this.fontAt = new Map();
    this.styles = new WeakMap();
    this.texts = [];
  }

  /** The page a screen rectangle is on, and where (px from its corner). */
  at(r) {
    const { boxes } = this.view;
    const y = r.top - this.origin.top;
    const page = this.view.pageAtY(y + Math.min(1, r.height / 2));
    const box = boxes[page];
    return { page, x: r.left - this.origin.left - (box.p.x ?? 0), y: y - box.top };
  }

  add(page, op, layer = 1) { this.pages[page]?.layers[layer].push(op); }

  image(key, make) {
    if (!this.imageAt.has(key)) { this.images.push(make()); this.imageAt.set(key, this.images.length - 1); }
    return this.imageAt.get(key);
  }

  /** A text style's font: its place in `fonts` (faces are found later, when all the text is known). */
  font(cs) {
    const bold = Number(cs.fontWeight) >= 600;
    const italic = /italic|oblique/.test(cs.fontStyle);
    const key = `${cs.fontFamily}|${bold}|${italic}`;
    if (!this.fontAt.has(key)) { this.fonts.push({ family: cs.fontFamily, bold, italic, chars: new Set() }); this.fontAt.set(key, this.fonts.length - 1); }
    return this.fontAt.get(key);
  }

  /** Text on one line: `words` [[text, left, width]] in screen px, its box's top and the style it has. */
  line(words, top, style, { deco = [], layer = 1, hidden = false, size = style.size, base = null } = {}) {
    if (!words.length) return;
    const baseline = base ?? top + style.up;
    const first = this.at({ left: words[0][1], top: baseline - style.up * 0.5, height: 1 });
    const x0 = words[0][1] - first.x;
    const box = this.view.boxes[first.page];
    const y = baseline - this.origin.top - box.top;
    const { color, alpha } = style.fill;
    const op = { op: 'text', font: style.font, size: round(size * K), color, y: round(y * K), words: words.map(([t, l, w]) => [t, round((l - x0) * K), round(w * K)]) };
    if (alpha < 0.999) op.alpha = round(alpha);
    if (hidden) op.hidden = true; else for (const [t] of words) for (const c of t) this.fonts[style.font].chars.add(c);
    this.add(first.page, op, layer);
    this.texts.push({ op, page: first.page, layer, css: style.css, sizePx: size });
    const end = words[words.length - 1];
    for (const d of hidden ? [] : deco) {
      const thick = Math.max(0.7, style.size / 16);
      const dy = d.kind === 'under' ? Math.max(1.5, style.size * 0.11) : d.kind === 'over' ? -style.up * 0.92 : -style.size * 0.3;
      const line = (more) => this.add(first.page, { op: 'line', x1: round((words[0][1] - x0) * K), x2: round((end[1] + end[2] - x0) * K), y1: round((y + dy + more) * K), y2: round((y + dy + more) * K), w: round(thick * K), color: d.color, dash: d.dash }, layer);
      line(0);
      if (d.double) line(thick * 2);
    }
    return op;
  }

  styleOf(el, pseudo = null) {
    if (!pseudo && this.styles.has(el)) return this.styles.get(el);
    const cs = getComputedStyle(el, pseudo);
    const size = parseFloat(cs.fontSize) || 14;
    const css = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    const style = { size, css, ...metricsOf(css), font: this.font(cs), fill: colorOf(cs.color) ?? { color: '#000000', alpha: 0 }, transform: cs.textTransform, caps: /small-caps/.test(cs.fontVariantCaps), hyphens: cs.hyphens === 'auto' };
    if (!pseudo) this.styles.set(el, style);
    return style;
  }

  /** The words of a text node, line by line. */
  text(node, deco, layer) {
    const el = node.parentElement;
    const style = this.styleOf(el);
    if (!style.fill.alpha) return;
    const range = document.createRange();
    const { data } = node;
    let line = [];
    let top = null;
    if (turnedText(this, node, layer) || verticalText(this, node, deco, layer)) return;
    const fx = effectOf(el);
    const flush = () => { if (line.length && this.line(line, top, style, { deco, layer }) && fx) this.texts[this.texts.length - 1].fx = fx; line = []; };
    // Manuscript paper: every letter by itself, as wide as it is (its box is wider).
    const boxed = Boolean(el.closest('[data-ms]'));
    const put = (text, r) => {
      if (top === null || Math.abs(r.top - top) > style.size * 0.3 || (line.length && r.left < line[line.length - 1][1])) { flush(); top = r.top; }
      let shown = text;
      if (style.transform === 'uppercase' || style.transform === 'full-size-kana') shown = text.toUpperCase();
      else if (style.transform === 'lowercase') shown = text.toLowerCase();
      else if (style.transform === 'capitalize') shown = text.replace(/^\p{L}/u, (c) => c.toUpperCase());
      line.push([shown.replace(/\u00ad/g, ''), r.left, r.width]);
    };
    const rectsOf = (a, b) => { range.setStart(node, a); range.setEnd(node, b); return [...range.getClientRects()].filter((r) => r.width > 0.01); };
    for (const m of data.matchAll(/[^\s\u200b]+/gu)) {
      const start = m.index;
      const end = start + m[0].length;
      const rects = rectsOf(start, end);
      if (!rects.length) continue;
      if (boxed) { let i = start; for (const c of m[0]) { const [r] = rectsOf(i, i + c.length); i += c.length; if (r) put(c, { left: r.left, top: r.top, width: widthIn(style.css, c) }); } continue; }
      if (style.caps && m[0] !== m[0].toUpperCase()) { this.smallCaps(node, start, m[0], rectsOf, style, deco, layer); continue; }
      if (rects.length === 1 && rects[0].height < style.size * 2.6) { put(m[0], rects[0]); continue; }
      // A word the line broke in (or with a large first letter): letter by letter, put together by line.
      let piece = null;
      const done = (broken) => { if (piece) { if (piece.style) { flush(); this.line([[piece.text, piece.left, piece.right - piece.left]], piece.top, piece.style, { deco, layer }); top = null; } else put(broken && style.hyphens && /\p{L}$/u.test(piece.text) && !/[\u1100-\ud7ff\u3040-\u9fff]/.test(piece.text) ? `${piece.text}-` : piece.text, { left: piece.left, top: piece.top, width: piece.right - piece.left }); } piece = null; };
      let at = start;
      for (const c of m[0]) {
        const [r] = rectsOf(at, at + c.length);
        at += c.length;
        if (!r) continue;
        const large = r.height > style.size * 2.6;
        if (large) { done(); piece = { text: c, left: r.left, right: r.right, top: r.top, style: this.styleOf(el.closest('[data-drop-cap]') ?? el, '::first-letter') }; done(); continue; }
        if (piece && Math.abs(r.top - piece.top) > style.size * 0.3) done(true);
        if (!piece) piece = { text: c, left: r.left, right: r.right, top: r.top }; else { piece.text += c; piece.right = Math.max(piece.right, r.right); }
      }
      done();
    }
    flush();
  }

  /** Small capitals: the small letters as smaller capitals. */
  smallCaps(node, start, word, rectsOf, style, deco, layer) {
    for (const m of word.matchAll(/\p{Ll}+|\P{Ll}+/gu)) {
      const [r] = rectsOf(start + m.index, start + m.index + m[0].length);
      if (!r) continue;
      const small = /\p{Ll}/u.test(m[0]);
      this.line([[small ? m[0].toUpperCase() : m[0], r.left, r.width]], r.top, style, { deco, layer, size: small ? style.size * 0.7 : style.size });
    }
  }

  /** An element's own colour and border. */
  box(el, cs, layer) {
    const fill = colorOf(cs.backgroundColor);
    const borders = SIDES.map((s) => { const w = parseFloat(cs[`border${s}Width`]); const st = cs[`border${s}Style`]; return w > 0 && st !== 'none' && st !== 'hidden' ? { w, st, ...colorOf(cs[`border${s}Color`]) } : null; }).map((b) => (b?.color ? b : null));
    if (!fill && !borders.some(Boolean)) return;
    const shared = /^table-cell$/.test(cs.display) && cs.borderCollapse === 'collapse';
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    for (const r of el.getClientRects()) {
      if (!r.width && !r.height) continue;
      // A box over several pages is drawn on each.
      const first = this.view.pageAtY(r.top - this.origin.top + 0.5);
      const last = this.view.pageAtY(r.bottom - this.origin.top - 0.5);
      for (let page = first; page <= Math.max(first, last); page += 1) {
        const b = this.view.boxes[page];
        if (!b) break;
        const x = r.left - this.origin.left - (b.p.x ?? 0);
        const y = r.top - this.origin.top - b.top;
        const top = Math.max(0, y);
        const bottom = Math.min(b.p.height, y + r.height);
        if (fill && bottom > top) this.add(page, { op: 'rect', x: round(x * K), y: round(top * K), w: round(r.width * K), h: round((bottom - top) * K), fill: fill.color, ...(fill.alpha < 0.999 ? { alpha: round(fill.alpha) } : {}), ...(radius ? { round: round(radius * K) } : {}) }, layer);
        const even = borders.every((s) => s && s.w === borders[0].w && s.color === borders[0].color && s.st === 'solid');
        if (radius && even) { const { w, color } = borders[0]; this.add(page, { op: 'rect', x: round((x + w / 2) * K), y: round((y + w / 2) * K), w: round((r.width - w) * K), h: round((r.height - w) * K), stroke: color, line: round(w * K), round: round(Math.max(0, radius - w / 2) * K) }, layer); continue; }
        borders.forEach((s, i) => {
          if (!s) return;
          const inner = shared ? 0 : s.w / 2;
          const [x1, y1, x2, y2] = [[x, y + inner, x + r.width, y + inner], [x + r.width - inner, y, x + r.width - inner, y + r.height], [x, y + r.height - inner, x + r.width, y + r.height - inner], [x + inner, y, x + inner, y + r.height]][i];
          if (Math.max(y1, y2) < 0 || Math.min(y1, y2) > b.p.height) return;
          const line = (off, w) => this.add(page, { op: 'line', x1: round((x1 + (i % 2 ? off : 0)) * K), y1: round((y1 + (i % 2 ? 0 : off)) * K), x2: round((x2 + (i % 2 ? off : 0)) * K), y2: round((y2 + (i % 2 ? 0 : off)) * K), w: round(w * K), color: s.color, dash: /dashed|dotted/.test(s.st) ? s.st : undefined }, layer);
          if (s.st === 'double' && s.w >= 3) { line(-s.w / 3, s.w / 3); line(s.w / 3, s.w / 3); } else line(0, s.w);
        });
      }
    }
  }

  /** The first line of text in `el`: { top, style } (for the mark before it). */
  firstLine(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim()) continue;
      range.selectNodeContents(node);
      const r = [...range.getClientRects()].find((q) => q.width > 0.01);
      if (r) return { top: r.top, left: r.left, style: this.styleOf(node.parentElement) };
    }
    const br = el.querySelector('br')?.getBoundingClientRect();
    return br?.height ? { top: br.top, style: this.styleOf(el) } : null;
  }

  /** A list item's number or bullet. */
  mark(li, cs) {
    const type = cs.listStyleType;
    if (!type || type === 'none' || cs.display !== 'list-item') return;
    const line = this.firstLine(li);
    if (!line) return;
    const style = this.styleOf(li);
    const left = li.getBoundingClientRect().left;
    const base = line.top + line.style.up;
    const list = li.parentElement;
    if (cs.listStyleImage !== 'none' && this.bullets?.get(bulletPicture(list.dataset.lf))) {
      const url = bulletPicture(list.dataset.lf);
      const side = Number(list.dataset.side) || style.size;
      const [w, h, png] = this.bullets.get(url);
      const k = side / Math.max(w, h);
      const at = this.at({ left: left - 7 - side + (side - w * k) / 2, top: base - side + (side - h * k) / 2, height: side });
      const image = this.image(url, () => ({ data: base64Of(png || url), kind: /^data:image\/jpeg/.test(url) ? 'jpeg' : 'png' }));
      this.add(at.page, { op: 'image', image, x: round(at.x * K), y: round(at.y * K), w: round(w * k * K), h: round(h * k * K) });
      return;
    }
    let n = list.tagName === 'OL' && list.hasAttribute('start') ? list.start : 1;
    for (const item of list.children) { if (item.hasAttribute('value')) n = item.value; if (item === li) break; if (item.tagName === 'LI') n += 1; }
    const text = li.dataset.marker ? `${li.dataset.marker}  ` : markText(type, n);
    if (verticalMark(this, li, text)) return;
    if (text !== null) {
      const w = widthIn(style.css, text);
      this.line([[text.trimEnd(), left - w, widthIn(style.css, text.trimEnd())]], 0, style, { base });
      return;
    }
    // The browser's own measures for a bullet.
    const { up } = style;
    const wide = (Math.trunc((up * 2) / 3) + 1) / 2;
    const at = this.at({ left: left - (up * 2) / 3 - 9, top: base - up + (3 * (up - (up * 2) / 3)) / 2, height: wide });
    const shape = { x: round(at.x * K), y: round(at.y * K), w: round(wide * K), h: round(wide * K) };
    const { color } = style.fill;
    if (type === 'circle') this.add(at.page, { op: 'ellipse', ...shape, stroke: color, line: 0.75 });
    else this.add(at.page, { op: type === 'square' ? 'rect' : 'ellipse', ...shape, fill: color });
  }

  async picture(outer, layer) {
    const el = (outer.matches('.math') && outer.querySelector('math')) || outer;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const at = this.at(r);
    const cs = getComputedStyle(el);
    let index;
    const plain = el.tagName === 'IMG' && /^data:image\/(png|jpeg)/.test(el.src) && !changed(cs) && cs.transform === 'none' && cs.filter === 'none' && cs.clipPath === 'none' && cs.borderTopLeftRadius === '0px' && (cs.objectFit === 'fill' || Math.abs(el.naturalWidth / el.naturalHeight - r.width / r.height) < 0.02);
    const frame = { x: round(at.x * K), y: round(at.y * K), w: round(r.width * K), h: round(r.height * K) };
    if (plain) index = this.image(el.src, () => ({ data: base64Of(el.src), kind: /^data:image\/png/.test(el.src) ? 'png' : 'jpeg' }));
    else if (el.tagName === 'IMG') {
      try {
        const made = await pictured(el, r);
        index = this.image(`${el.src}|${el.getAttribute('style')}|${made.w}x${made.h}`, () => ({ data: made.data, kind: made.kind }));
        Object.assign(frame, { x: round((at.x - made.pad + made.x) * K), y: round((at.y - made.pad + made.y) * K), w: round(made.w * K), h: round(made.h * K) });
      } catch { return; }
    } else {
      try {
        const made = await drawn(el, { hideText: el.matches('.shape') });
        index = this.image(`${el.outerHTML}|${made.w}x${made.h}`, () => ({ data: made.data, kind: made.kind }));
        Object.assign(frame, { x: round((at.x - made.pad) * K), y: round((at.y - made.pad) * K), w: round(made.w * K), h: round(made.h * K) });
      } catch { return; }
    }
    this.add(at.page, { op: 'image', image: index, ...frame, ...(Number(cs.opacity) < 0.999 ? { alpha: round(Number(cs.opacity)) } : {}) }, layer);
    if (plain) this.box(el, cs, layer);
    const words = outer.matches('.math') ? (outer.dataset.tex || outer.textContent).trim() : '';
    if (words) this.line([[words, r.left, r.width]], r.top, this.styleOf(el), { hidden: true, base: r.bottom - r.height * 0.25, size: r.height * 0.7 });
  }

  /** A drawn shape: its drawing as a picture, its text as text over it (both as a picture when it is turned); a group's objects one by one. */
  async shape(el, cs, deco, layer) {
    const turned = cs.rotate !== 'none' && !/^(0|360|-360)deg$/.test(cs.rotate);
    if (el.dataset.shape === 'group' && !turned && cs.scale === 'none') { await this.walk(el, deco, layer); return; }
    const words = el.textContent.trim();
    const whole = turned && Boolean(words || el.querySelector('img')) || el.dataset.shape === 'group';
    const r = el.getBoundingClientRect();
    try {
      const made = await shapeDrawn(el, whole);
      if (made) {
        const at = this.at(r);
        this.add(at.page, { op: 'image', image: this.image(`${el.outerHTML}|${r.width}x${r.height}`, () => ({ data: made.data, kind: made.kind })), x: round((at.x - made.pad + made.x) * K), y: round((at.y - made.pad + made.y) * K), w: round(made.w * K), h: round(made.h * K) }, layer);
      }
    } catch { /* its text is there */ }
    if (whole) { if (words) this.line([[words.replace(/\s+/g, ' '), r.left, r.width]], r.top, this.styleOf(el), { hidden: true, base: r.top + r.height / 2 }); } else await this.walk(el, deco, layer);
  }

  /** Everything under `root`, in the order it is painted. */
  async walk(root, deco = [], layer = 1) {
    for (const node of root.childNodes) {
      if (node.nodeType === 3) { if (node.data.trim()) this.text(node, deco, layer); continue; }
      if (node.nodeType !== 1) continue;
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (node.matches('button, style, script')) continue;
      const own = cs.position === 'absolute' && node.matches('[data-wrap]') ? (node.dataset.wrap === 'behind' ? 0 : 2) : layer;
      const more = node.dataset.ix?.includes('"obj"') ? moreOf(node) : null;
      // (A box that stands for a picture the document does not have is not printed.)
      if (more?.missing) continue;
      if (more?.href) this.link(node, more.href);
      // The objects of a group keep the order they have in it.
      if (node.matches('.shape.drawn')) { await this.shape(node, cs, deco, node.parentElement.matches('.shape[data-shape="group"]') ? layer : own); continue; }
      if (node.matches('img, .math')) { await this.picture(node, node.parentElement.matches('.shape[data-shape="group"]') ? layer : own); continue; }
      if (node.matches('.enclose')) { enclosed(this, node, own); continue; }
      if (node.dataset.commentSign && node.closest('.with-comments') && cs.borderBottomStyle !== 'none') proofMark(this, node, own);
      if (node.matches('.ruby')) rubyNote(this, node, own);
      if (node.matches('.shape')) { await this.picture(node, own); await this.walk(node, deco, own); continue; }
      if (node.matches('input[type="checkbox"]')) { this.tick(node); continue; }
      if (cs.display !== 'contents') this.box(node, cs, own);
      if (node.matches('.part-box') && cs.backgroundImage !== 'none') await boxLook(this, node, cs, own);
      if (node.tagName === 'TABLE') await tableLook(this, node, own);
      if (node.matches('td, th')) await cellLook(this, node, own);
      if (node.matches('a[href]')) this.link(node);
      if (node.tagName === 'LI' && !node.dataset.lead) this.mark(node, cs);
      if (node.matches('.note')) { const l = this.firstLine(node); const p = this.styleOf(node, '::before'); if (l && node.dataset.label) this.line([[node.dataset.label, node.getBoundingClientRect().left, widthIn(p.css, node.dataset.label)]], 0, p, { base: l.top + l.style.up }); }
      if (node.matches('.toc-page, span.tab[data-leader]')) this.leader(node);
      const lead = node.dataset.hnum || node.dataset.lead;
      if (lead) {
        // The number of a heading (or of a list whose numbers stand in the text), just before its first letter.
        const l = this.firstLine(node);
        const p = this.styleOf(node, node.dataset.hnum ? '::before' : '::marker');
        if (l) this.line([[lead, l.left - widthIn(p.css, `${lead} `), widthIn(p.css, lead)]], 0, p, { base: l.top + l.style.up, deco });
      }
      const lines = cs.textDecorationLine;
      let next = deco;
      if (lines && lines !== 'none') {
        const color = colorOf(cs.textDecorationColor)?.color ?? '#000000';
        const st = cs.textDecorationStyle;
        next = [...deco];
        for (const [word, kind] of [['underline', 'under'], ['line-through', 'through'], ['overline', 'over']]) if (lines.includes(word)) next.push({ kind, color, dash: /dashed|dotted/.test(st) ? st : undefined, double: st === 'double' });
      }
      await this.walk(node, next, own);
    }
  }

  tick(box) {
    const r = box.getBoundingClientRect();
    const { page, x, y } = this.at(r);
    this.add(page, { op: 'rect', x: round(x * K), y: round(y * K), w: round(r.width * K), h: round(r.height * K), stroke: '#555555', line: 0.75, round: 1.5 });
    if (!box.checked) return;
    const p = (a, b) => [round((x + r.width * a) * K), round((y + r.height * b) * K)];
    const [a, b, c] = [p(0.22, 0.52), p(0.42, 0.74), p(0.8, 0.28)];
    for (const [s, e] of [[a, b], [b, c]]) this.add(page, { op: 'line', x1: s[0], y1: s[1], x2: e[0], y2: e[1], w: 1.2, color: '#1f3864' });
  }

  /** The dots, dashes or line before a page number or a tab stop. */
  leader(el) {
    const r = el.getBoundingClientRect();
    const toc = el.matches('.toc-page');
    const style = this.styleOf(el);
    const kind = toc ? el.closest('.toc')?.dataset.leader ?? 'dot' : el.dataset.leader;
    if (kind === 'none') return;
    let { right } = r;
    if (toc) { const range = document.createRange(); range.selectNodeContents(el); const t = range.getBoundingClientRect(); right = t.width ? t.left - 5 : right; }
    const left = toc ? r.left + 5 : r.left;
    if (right - left < 4) return;
    const { page, x, y } = this.at({ left, top: r.top, height: r.height });
    const line = y + r.height - (toc ? style.size * 0.45 : style.size * 0.3);
    this.add(page, { op: 'line', x1: round(x * K), x2: round((x + right - left) * K), y1: round(line * K), y2: round(line * K), w: /dash|hyphen|line|underscore/.test(kind) ? 0.6 : 1, color: toc ? '#8a9099' : style.fill.color, dash: /dash|hyphen/.test(kind) ? 'dashed' : /line|underscore/.test(kind) ? undefined : 'dotted' });
  }

  link(a, href = a.getAttribute('href')) {
    let to = null;
    if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1));
      const el = id && this.view.flow.querySelector(`[id="${CSS.escape(id)}"], [name="${CSS.escape(id)}"], [data-note-body="${CSS.escape(id)}"]`);
      if (!el) return;
      const d = this.at(el.getBoundingClientRect());
      to = { page: d.page, top: round(d.y * K) };
    } else if (/^(https?|mailto|tel|ftp):/i.test(href)) to = { uri: encodeURI(decodeURI(href)) };
    if (!to) return;
    for (const r of a.getClientRects()) {
      if (!r.width) continue;
      const at = this.at(r);
      this.pages[at.page]?.links.push({ x: round(at.x * K), y: round(at.y * K), w: round(r.width * K), h: round(r.height * K), ...to });
    }
  }

  /** Text no font at hand can write is drawn (in the fonts of the browser) and stays behind as text. */
  drawText(item) {
    const { op, css, fx = null } = item;
    const scale = 3;
    const room = fx?.room ?? 2;
    const first = op.words[0];
    const last = op.words[op.words.length - 1];
    const wide = (last[1] + last[2] - first[1]) / K + room * 2;
    const size = item.sizePx;
    const key = `${op.angle ?? 0}|${css}|${fx ? JSON.stringify(fx) : ''}|${op.color}|${size}|${JSON.stringify(op.words.map(([t, x, w]) => [t, round(x - first[1]), w]))}`;
    const up = size * 1.15 + room - 2;
    const high = size * 1.6 + (room - 2) * 2;
    const image = this.image(key, () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil((op.angle ? high : wide) * scale));
      canvas.height = Math.max(1, Math.ceil((op.angle ? wide : high) * scale));
      const g = canvas.getContext('2d');
      g.scale(scale, scale);
      // (On its side, in a vertical line: pdfplus.js.)
      if (op.angle === 90) { g.translate(high, 0); g.rotate(Math.PI / 2); }
      if (op.angle === -90) { g.translate(0, wide); g.rotate(-Math.PI / 2); }
      g.font = css.replace(/[\d.]+px/, `${size}px`);
      g.fillStyle = op.color;
      for (const [t, x, w] of op.words) {
        const natural = g.measureText(t).width || 1;
        g.save();
        g.translate((x - first[1]) / K + room, up);
        g.scale(w / K / natural || 1, 1);
        if (fx) paintEffect(g, t, fx, scale); else g.fillText(t, 0, 0);
        g.restore();
      }
      return { data: base64Of(canvas.toDataURL('image/png')), kind: 'png' };
    });
    op.hidden = true;
    const place = op.angle === -90 ? { x: round(first[1] - up * K), y: round(op.y - (wide - room) * K), w: round(high * K), h: round(wide * K) } : op.angle === 90 ? { x: round(first[1] - (high - up) * K), y: round(op.y - room * K), w: round(high * K), h: round(wide * K) } : { x: round(first[1] - room * K), y: round(op.y - up * K), w: round(wide * K), h: round(high * K) };
    const list = this.pages[item.page].layers[item.layer];
    list.splice(list.indexOf(op), 0, { op: 'image', image, ...place, ...(op.alpha ? { alpha: op.alpha } : {}) });
  }

  /** A picture over the whole paper of a page. */
  paper(page, p, image, alpha = 1) {
    if (image !== null) this.add(page, { op: 'image', image, x: 0, y: 0, w: round(p.width * K), h: round(p.height * K), ...(alpha < 0.999 ? { alpha: round(alpha) } : {}) }, 0);
  }

  /** The pictures of bullets: how large each is, as a PNG when the file has no other place for it. */
  async readBullets() {
    this.bullets = new Map();
    for (const list of this.view.stack.querySelectorAll('ul[data-lf^="bullet:data:image/"]')) {
      const url = bulletPicture(list.dataset.lf);
      if (this.bullets.has(url)) continue;
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { this.bullets.set(url, null); continue; }
      const [w, h] = [img.naturalWidth || 64, img.naturalHeight || 64];
      let png = '';
      if (!/^data:image\/(png|jpeg)/.test(url)) {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [w, h];
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        png = canvas.toDataURL('image/png');
      }
      this.bullets.set(url, [w, h, png]);
    }
  }

  async read() {
    const { view } = this;
    await this.readBullets();
    for (const sheet of view.sheets.children) {
      const page = Number(sheet.dataset.page);
      const fill = colorOf(getComputedStyle(sheet).backgroundColor);
      const { p } = view.boxes[page];
      if (fill && fill.color !== '#ffffff') this.add(page, { op: 'rect', x: 0, y: 0, w: round(p.width * K), h: round(p.height * K), fill: fill.color }, 0);
      const shade = sheet.querySelector(':scope > .sheet-shade');
      if (shade) this.paper(page, p, shadeOf(this, getComputedStyle(shade).backgroundImage, p));
      const picture = sheet.querySelector(':scope > .sheet-picture');
      if (picture) this.paper(page, p, await backOf(this, picture, p), Number(getComputedStyle(picture).opacity));
      const border = sheet.querySelector(':scope > .sheet-border');
      if (border) this.box(border, getComputedStyle(border), 0);
      const mark = sheet.querySelector(':scope > .sheet-watermark > span');
      if (mark?.textContent) {
        const style = this.styleOf(mark);
        const text = mark.textContent;
        const w = widthIn(style.css, text);
        const angle = Number(mark.dataset.angle ?? -40);
        const turn = (angle * Math.PI) / 180;
        const mid = (style.up - style.down) / 2;
        const x = p.width / 2 - (w / 2) * Math.cos(turn) - mid * Math.sin(turn);
        const y = p.height / 2 - (w / 2) * Math.sin(turn) + mid * Math.cos(turn);
        const op = { op: 'text', font: style.font, size: round(style.size * K), color: style.fill.color, alpha: round(style.fill.alpha * Number(getComputedStyle(mark).opacity)), y: round(y * K), words: [[text, round(x * K), round(w * K)]], angle };
        for (const c of text) this.fonts[style.font].chars.add(c);
        this.add(page, op, 0);
      }
      paperLines(this, sheet, page);
      for (const part of sheet.querySelectorAll(':scope > .sheet-part')) if (!part.hidden) await this.walk(part, [], part.matches('.sheet-master') ? 0 : 1);
    }
    await this.walk(view.under, [], 0);
    await this.walk(view.body);
    if (!view.notesWrap.hidden) await this.walk(view.notesWrap);
    this.outline = [...view.body.querySelectorAll(OUTLINE)].filter((h) => h.textContent.trim() && h.getClientRects().length).map((h) => { const d = this.at(h.getBoundingClientRect()); return { title: h.textContent.trim(), level: outlineLevel(h), page: d.page, top: round(d.y * K) }; });
  }
}

/** Waits until the pictures under `el` are there. */
const pictures = (el) => Promise.all([...el.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }))));

/**
 * `model` (the word processor's document) as a PDF's bytes (base64). `core`: the core's call;
 * `settings`: the program's settings; `ask(chars)`: called when letters have no font here: true when the
 * user gave one; `refresh(view)`: brings the contents lists up to date (true: there are some). → { data, pages, drawn: how many pieces of text had no font and were drawn }.
 */
export async function documentPdf(model, { core, settings = {}, name = '', ask = null, meta = null, refresh = null }) {
  // (Asked first: the browser lets the page read fonts only right after a click.)
  const fonts = await pdfFonts(core);
  const parts = await core('toEditor', { doc: model });
  const host = document.createElement('div');
  host.className = settings.markupPrint ? 'pdf-pages with-comments' : 'pdf-pages';
  host.inert = true;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  const view = new DocView(host, { settings: () => settings, name: () => name, whole: true });
  try {
    view.load(model, parts);
    for (const root of [view.body, view.notes]) root.contentEditable = 'false';
    await Promise.all([pictures(view.stack), document.fonts?.ready]);
    view.layout();
    // (The contents list: its page numbers are those of these pages.)
    if (refresh?.(view)) view.layout();
    const out = new Pages(view);
    await out.read();
    const faces = [];
    for (const f of out.fonts) faces.push(await fonts.faces(f, ask));
    let drawnText = 0;
    for (const item of out.texts) {
      if (item.op.hidden) continue;
      const { missing } = faces[item.op.font];
      const words = item.op.words.map(([t]) => t).join('');
      if (item.fx || SHAPED.test(words) || [...words].some((c) => missing.has(c))) { out.drawText(item); drawnText += 1; }
    }
    const data = await core('pdf.compose', {
      fonts: out.fonts.map((f, i) => ({ faces: faces[i].names, bold: f.bold, italic: f.italic })),
      images: out.images,
      pages: out.pages.map(({ width, height, layers, links }) => ({ width, height, ops: layers.flat(), links })),
      outline: out.outline,
      meta: meta ?? { title: model.meta?.title || name.replace(/\.[^.]+$/, ''), author: model.meta?.author ?? '', subject: model.meta?.subject ?? '', keywords: model.meta?.keywords ?? '' },
      lang: model.meta?.language || document.documentElement.lang || '',
    });
    return { data, pages: out.pages.length, drawn: drawnText };
  } finally {
    view.destroy();
    host.remove();
  }
}

