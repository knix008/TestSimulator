// What the print window works out without a page to draw on: papers, which pages, how many on a sheet, where a picture goes.

/** [width, height] in mm, upright. */
export const PAPERS = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148], B4: [257, 364], B5: [182, 257],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8], Photo4x6: [101.6, 152.4], CUSTOM: null,
};
export const MARGINS = { none: [0, 0, 0, 0], narrow: [8, 8, 8, 8], normal: [16, 14, 16, 14], wide: [25, 25, 25, 25] };
export const SIDES = ['top', 'right', 'bottom', 'left'];
export const PER_SHEET = [1, 2, 4, 6, 9];

export const DEFAULTS = {
  printer: '', color: true, duplex: 'off', collate: true,
  paper: 'A4', customWidth: 210, customHeight: 297, landscape: false, margins: { top: 16, right: 14, bottom: 16, left: 14 },
  perSheet: 1, border: false, fit: 'fit', percent: 100, place: 'center', reverse: false,
  header: ['{title}', '', ''], footer: ['', '{page} / {pages}', ''], headerOn: true, footerOn: true, smallSize: 8,
  fontSize: 10.5, toc: true, pictures: true, chapterBreak: false,
  // What was printed last of what is on the screen, by kind: 'window', 'view', 'editor', 'render'.
  wanted: 'window',
};

const num = (v, low, high, or) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.min(high, Math.max(low, Number(v))) : or);
const pick = (v, list, or) => (list.includes(v) ? v : or);
const words = (v, or) => (Array.isArray(v) && v.length === 3 ? v.map((x) => String(x ?? '').slice(0, 200)) : [...or]);

/** What the program shows is wider than tall: it is printed on its side unless told otherwise. */
export const defaultsFor = (what) => ({ ...structuredClone(DEFAULTS), landscape: what === 'view' });

/** Options as they were kept, with everything that makes no sense put right. */
export function normalize(kept) {
  const o = { ...DEFAULTS, ...(kept && typeof kept === 'object' ? kept : {}) };
  const on = (key) => (typeof o[key] === 'boolean' ? o[key] : DEFAULTS[key]);
  const paper = Object.hasOwn(PAPERS, o.paper) ? o.paper : DEFAULTS.paper;
  const out = {
    ...DEFAULTS, printer: String(o.printer ?? ''), color: on('color'), duplex: pick(o.duplex, ['off', 'long', 'short'], 'off'), collate: on('collate'),
    paper, customWidth: num(o.customWidth, 50, 2000, 210), customHeight: num(o.customHeight, 50, 2000, 297), landscape: on('landscape'),
    perSheet: pick(o.perSheet, PER_SHEET, 1), border: on('border'), fit: pick(o.fit, ['fit', 'fill', 'percent'], 'fit'), percent: num(o.percent, 5, 1000, 100),
    place: pick(o.place, ['center', 'top', 'corner'], 'center'), reverse: on('reverse'),
    header: words(o.header, DEFAULTS.header), footer: words(o.footer, DEFAULTS.footer), headerOn: on('headerOn'), footerOn: on('footerOn'), smallSize: num(o.smallSize, 5, 14, 8),
    fontSize: num(o.fontSize, 6, 20, 10.5), toc: on('toc'), pictures: on('pictures'), chapterBreak: on('chapterBreak'), wanted: pick(o.wanted, ['window', 'view', 'editor', 'render'], 'window'),
  };
  // Margins always leave room to print in.
  const { width, height } = pageSize(out);
  const m = Object.fromEntries(SIDES.map((side) => [side, num(o.margins?.[side], 0, (side === 'left' || side === 'right' ? width : height) * 0.4, DEFAULTS.margins[side])]));
  return { ...out, margins: m };
}

/** One page, in mm, as it is held. */
export function pageSize(o) {
  const [w, h] = PAPERS[o.paper] ?? [Math.min(o.customWidth, o.customHeight), Math.max(o.customWidth, o.customHeight)];
  return o.landscape ? { width: h, height: w } : { width: w, height: h };
}

/** The preset of margins these are, or 'custom'. */
export const marginPreset = (m) => Object.keys(MARGINS).find((key) => MARGINS[key].every((v, i) => v === m[SIDES[i]])) ?? 'custom';

/** The sheet of paper and the places of the pages on it, in mm: two or six pages turn the sheet, so that they come out as large as they can. */
export function sheetOf(o) {
  const page = pageSize(o);
  const n = o.perSheet;
  if (n === 1) return { width: page.width, height: page.height, scale: 1, cells: [{ x: 0, y: 0 }] };
  const turned = n === 2 || n === 6;
  const [width, height] = turned ? [page.height, page.width] : [page.width, page.height];
  const [many, few] = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] }[n];
  const [cols, rows] = width >= height ? [many, few] : [few, many];
  const gap = 4;
  const [cw, ch] = [(width - gap * (cols + 1)) / cols, (height - gap * (rows + 1)) / rows];
  const scale = Math.min(cw / page.width, ch / page.height);
  const cells = Array.from({ length: n }, (_, i) => ({
    x: gap + (i % cols) * (cw + gap) + (cw - page.width * scale) / 2,
    y: gap + Math.floor(i / cols) * (ch + gap) + (ch - page.height * scale) / 2,
  }));
  return { width, height, scale, cells };
}

/** "1-3, 5, 9-" → the page numbers within 1 … total, in order; null when it makes no sense. */
export function pageRange(text, total) {
  const s = String(text ?? '').replace(/\s+/g, '');
  const out = new Set();
  for (const part of s.split(',')) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!part || !m || (!m[1] && !m[3])) return null;
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : total) : from;
    if (!from || from > to && from <= total) return null;
    for (let n = from; n <= Math.min(to, total); n++) out.add(n);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
}

/** The pages to print: { mode: 'all' | 'current' | 'odd' | 'even' | 'range', text, current }. null: the range cannot be read. */
export function chosenPages({ mode, text, current }, total, reverse = false) {
  const all = Array.from({ length: total }, (_, i) => i + 1);
  const picked = mode === 'range' ? pageRange(text, total) : mode === 'current' ? all.filter((n) => n === current) : mode === 'odd' ? all.filter((n) => n % 2) : mode === 'even' ? all.filter((n) => n % 2 === 0) : all;
  return picked && reverse ? [...picked].reverse() : picked;
}

/** The pages on each sheet of paper. */
export const sheetsOf = (pages, perSheet) => Array.from({ length: Math.ceil(pages.length / perSheet) }, (_, i) => pages.slice(i * perSheet, (i + 1) * perSheet));

/** {title}, {name}, {date}, {time}, {page}, {pages} in a header or a footer. */
export const fillTokens = (text, values) => String(text).replace(/\{(title|name|date|time|page|pages)\}/g, (_, key) => String(values[key] ?? ''));

const MM_PER_PX = 25.4 / 96;
/** Where a picture goes in the box inside the margins, in mm. `picture`: its size on the screen in px. */
export function placePicture(picture, box, { fit, percent, place }) {
  const [w0, h0] = [Math.max(1, picture.width) * MM_PER_PX, Math.max(1, picture.height) * MM_PER_PX];
  const k = fit === 'percent' ? percent / 100 : fit === 'fill' ? Math.max(box.width / w0, box.height / h0) : Math.min(box.width / w0, box.height / h0);
  const [width, height] = [w0 * k, h0 * k];
  const x = place === 'corner' ? 0 : (box.width - width) / 2;
  const y = place === 'center' ? (box.height - height) / 2 : 0;
  return { x, y, width, height, scale: k, cut: width > box.width + 0.01 || height > box.height + 0.01 };
}

/** What the program is told about the paper and the printer. */
export function jobOf(o, copies) {
  const { width, height } = sheetOf(o);
  return { printer: o.printer, copies: num(copies, 1, 999, 1), collate: o.collate, color: o.color, duplex: o.duplex, widthMm: width, heightMm: height };
}
