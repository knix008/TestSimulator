import { contrast, luminance, mix } from '../themes.js';
import { makeDrawn, needsDrawing, paintDrawn } from './drawnlook.js';

// Drawn shapes on the page. A star, a heart … is a CSS box whose outline and fill are a picture
// behind its text (the same picture the HTML export and printing use: crates/docscore/src/shapes.rs),
// so the line goes all the way round and the text is not cut off as a clip-path would cut both.

// Outlines in a 21600 × 21600 box (M, L, C, Z; numbers in pairs). The same table is in
// crates/docscore/src/shapes.rs; a test there keeps the two equal.
export const OUTLINES = {
  triangle: 'M 10800 0 L 21600 21600 L 0 21600 Z',
  diamond: 'M 10800 0 L 21600 10800 L 10800 21600 L 0 10800 Z',
  arrow: 'M 0 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 0 15120 Z',
  star: 'M 10797 0 L 13321 8256 L 21600 8256 L 14878 13405 L 17401 21600 L 10797 16580 L 4198 21600 L 6722 13405 L 0 8256 L 8278 8256 Z',
  callout: 'M 0 0 L 21600 0 L 21600 16200 L 8640 16200 L 4752 21600 L 5400 16200 L 0 16200 Z',
  hexagon: 'M 5400 0 L 16200 0 L 21600 10800 L 16200 21600 L 5400 21600 L 0 10800 Z',
  heart: 'M 10800 5400 C 15300 -7200 32850 5400 10800 21600 C -11250 5400 6300 -7200 10800 5400 Z',
  cloud: 'M 3216 8300 C -137 5617 3116 1549 6470 4232 C 5337 572 9268 -643 10401 3015 C 11513 -1390 15761 -318 14649 4087 C 17778 1255 21004 4820 17875 7652 C 22247 7274 22720 12752 18349 13130 C 22309 15719 19528 19974 15567 17384 C 16878 21369 11712 23068 10401 19083 C 8909 23132 4298 21432 5789 17384 C 2833 19506 260 15921 3216 13799 C -805 13799 -805 8300 3216 8300 Z',
  snip: 'M 0 0 L 17280 0 L 21600 4320 L 21600 21600 L 0 21600 Z',
  rtriangle: 'M 0 0 L 21600 21600 L 0 21600 Z',
  parallelogram: 'M 5400 0 L 21600 0 L 16200 21600 L 0 21600 Z',
  trapezoid: 'M 5400 0 L 16200 0 L 21600 21600 L 0 21600 Z',
  pentagon: 'M 10800 0 L 21600 8250 L 17475 21600 L 4125 21600 L 0 8250 Z',
  octagon: 'M 6326 0 L 15274 0 L 21600 6326 L 21600 15274 L 15274 21600 L 6326 21600 L 0 15274 L 0 6326 Z',
  cross: 'M 7200 0 L 14400 0 L 14400 7200 L 21600 7200 L 21600 14400 L 14400 14400 L 14400 21600 L 7200 21600 L 7200 14400 L 0 14400 L 0 7200 L 7200 7200 Z',
  can: 'M 0 3600 C 0 1612 4835 0 10800 0 C 16765 0 21600 1612 21600 3600 L 21600 18000 C 21600 19988 16765 21600 10800 21600 C 4835 21600 0 19988 0 18000 Z M 0 3600 C 0 5588 4835 7200 10800 7200 C 16765 7200 21600 5588 21600 3600 C 21600 5588 16765 7200 10800 7200 C 4835 7200 0 5588 0 3600 Z',
  cube: 'M 0 5400 L 5400 0 L 21600 0 L 21600 16200 L 16200 21600 L 0 21600 Z M 0 5400 L 16200 5400 L 21600 0 L 16200 5400 L 16200 21600 L 16200 5400 Z',
  teardrop: 'M 0 10800 C 0 4835 4835 0 10800 0 L 21600 0 L 21600 10800 C 21600 16765 16765 21600 10800 21600 C 4835 21600 0 16765 0 10800 Z',
  moon: 'M 21600 0 C 9670 0 0 4835 0 10800 C 0 16765 9670 21600 21600 21600 C 14400 18600 10800 15000 10800 10800 C 10800 6600 14400 3000 21600 0 Z',
  lightning: 'M 8458 0 L 0 3923 L 7564 8416 L 4993 9720 L 12197 13904 L 9987 14934 L 21600 21600 L 14768 12911 L 16558 12016 L 11030 6840 L 12831 6120 Z',
  sun: 'M 16200 10800 C 16200 13782 13782 16200 10800 16200 C 7818 16200 5400 13782 5400 10800 C 5400 7818 7818 5400 10800 5400 C 13782 5400 16200 7818 16200 10800 Z M 21600 10800 L 17671 12136 L 17671 9464 Z M 18437 18437 L 14714 16603 L 16603 14714 Z M 10800 21600 L 9464 17671 L 12136 17671 Z M 3163 18437 L 4997 14714 L 6886 16603 Z M 0 10800 L 3929 9464 L 3929 12136 Z M 3163 3163 L 6886 4997 L 4997 6886 Z M 10800 0 L 12136 3929 L 9464 3929 Z M 18437 3163 L 16603 6886 L 14714 4997 Z',
  wave: 'M 0 2700 C 7200 -2700 14400 8100 21600 2700 L 21600 18900 C 14400 24300 7200 13500 0 18900 Z',
  leftarrow: 'M 21600 6480 L 7560 6480 L 7560 0 L 0 10800 L 7560 21600 L 7560 15120 L 21600 15120 Z',
  uparrow: 'M 6480 21600 L 6480 7560 L 0 7560 L 10800 0 L 21600 7560 L 15120 7560 L 15120 21600 Z',
  downarrow: 'M 6480 0 L 15120 0 L 15120 14040 L 21600 14040 L 10800 21600 L 0 14040 L 6480 14040 Z',
  leftrightarrow: 'M 0 10800 L 5400 0 L 5400 6480 L 16200 6480 L 16200 0 L 21600 10800 L 16200 21600 L 16200 15120 L 5400 15120 L 5400 21600 Z',
  chevron: 'M 0 0 L 16200 0 L 21600 10800 L 16200 21600 L 0 21600 L 5400 10800 Z',
  homeplate: 'M 0 0 L 16200 0 L 21600 10800 L 16200 21600 L 0 21600 Z',
  star4: 'M 0 10800 L 8100 8100 L 10800 0 L 13500 8100 L 21600 10800 L 13500 13500 L 10800 21600 L 8100 13500 Z',
  star6: 'M 10800 0 L 14400 5400 L 21600 5400 L 18000 10800 L 21600 16200 L 14400 16200 L 10800 21600 L 7200 16200 L 0 16200 L 3600 10800 L 0 5400 L 7200 5400 Z',
  star8: 'M 10800 0 L 13693 3815 L 18437 3163 L 17785 7907 L 21600 10800 L 17785 13693 L 18437 18437 L 13693 17785 L 10800 21600 L 7907 17785 L 3163 18437 L 3815 13693 L 0 10800 L 3815 7907 L 3163 3163 L 7907 3815 Z',
  ovalcallout: 'M 4605 14735 C 92 12365 -1319 7827 1331 4204 C 3981 581 9843 -965 14933 617 C 20023 2198 22710 6399 21169 10367 C 19627 14334 14351 16794 8925 16077 L 4752 21600 Z',
  terminator: 'M 3600 0 L 18000 0 C 19988 0 21600 4835 21600 10800 C 21600 16765 19988 21600 18000 21600 L 3600 21600 C 1612 21600 0 16765 0 10800 C 0 4835 1612 0 3600 0 Z',
  document: 'M 0 0 L 21600 0 L 21600 17322 C 10800 17322 10800 23922 0 20172 Z',
  delay: 'M 0 0 L 10800 0 C 16765 0 21600 4835 21600 10800 C 21600 16765 16765 21600 10800 21600 L 0 21600 Z',
  updownarrow: 'M 10800 0 L 21600 5400 L 15120 5400 L 15120 16200 L 21600 16200 L 10800 21600 L 0 16200 L 6480 16200 L 6480 5400 L 0 5400 Z',
  quadarrow: 'M 10800 0 L 14400 3600 L 12000 3600 L 12000 9600 L 18000 9600 L 18000 7200 L 21600 10800 L 18000 14400 L 18000 12000 L 12000 12000 L 12000 18000 L 14400 18000 L 10800 21600 L 7200 18000 L 9600 18000 L 9600 12000 L 3600 12000 L 3600 14400 L 0 10800 L 3600 7200 L 3600 9600 L 9600 9600 L 9600 3600 L 7200 3600 Z',
  notchedarrow: 'M 0 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 0 15120 L 4320 10800 Z',
  stripedarrow: 'M 0 6480 L 1350 6480 L 1350 15120 L 0 15120 Z M 2700 6480 L 4050 6480 L 4050 15120 L 2700 15120 Z M 5400 6480 L 14040 6480 L 14040 0 L 21600 10800 L 14040 21600 L 14040 15120 L 5400 15120 Z',
  bentuparrow: 'M 0 16200 L 13500 16200 L 13500 5400 L 10800 5400 L 16200 0 L 21600 5400 L 18900 5400 L 18900 21600 L 0 21600 Z',
  star7: 'M 10800 0 L 13377 5448 L 19244 4066 L 16591 9478 L 21329 13203 L 15444 14504 L 15486 20530 L 10800 16740 L 6114 20530 L 6156 14504 L 271 13203 L 5009 9478 L 2356 4066 L 8223 5448 Z',
  star12: 'M 10800 0 L 12896 2976 L 16200 1447 L 16528 5072 L 20153 5400 L 18624 8704 L 21600 10800 L 18624 12896 L 20153 16200 L 16528 16528 L 16200 20153 L 12896 18624 L 10800 21600 L 8704 18624 L 5400 20153 L 5072 16528 L 1447 16200 L 2976 12896 L 0 10800 L 2976 8704 L 1447 5400 L 5072 5072 L 5400 1447 L 8704 2976 Z',
  rightcallout: 'M 0 0 L 12960 0 L 12960 7020 L 16200 7020 L 16200 3780 L 21600 10800 L 16200 17820 L 16200 14580 L 12960 14580 L 12960 21600 L 0 21600 Z',
  leftcallout: 'M 21600 0 L 8640 0 L 8640 7020 L 5400 7020 L 5400 3780 L 0 10800 L 5400 17820 L 5400 14580 L 8640 14580 L 8640 21600 L 21600 21600 Z',
  downcallout: 'M 0 0 L 0 12960 L 7020 12960 L 7020 16200 L 3780 16200 L 10800 21600 L 17820 16200 L 14580 16200 L 14580 12960 L 21600 12960 L 21600 0 Z',
  upcallout: 'M 0 21600 L 0 8640 L 7020 8640 L 7020 5400 L 3780 5400 L 10800 0 L 17820 5400 L 14580 5400 L 14580 8640 L 21600 8640 L 21600 21600 Z',
  manualinput: 'M 0 4320 L 21600 0 L 21600 21600 L 0 21600 Z',
  manualop: 'M 0 0 L 21600 0 L 17280 21600 L 4320 21600 Z',
  merge: 'M 0 0 L 21600 0 L 10800 21600 Z',
};

/** The kinds the editor inserts, by group, in the order of the Shapes menu and the Insert panel. */
/** The colour of each group of shapes in the pickers (a tone of the icons, so it suits every theme). */
export const SHAPE_TONES = { lines: 'blue', rects: 'orange', basic: 'green', arrows: 'sky', math: 'purple', flowchart: 'teal', stars: 'amber', callouts: 'pink', action: 'indigo', other: 'brown' };

export const SHAPE_GROUPS = [
  ['basic', ['line', 'textbox', 'rect', 'roundrect', 'snip', 'ellipse', 'triangle', 'rtriangle', 'diamond', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon', 'cross', 'can', 'cube', 'teardrop', 'heart', 'moon', 'lightning', 'sun', 'cloud', 'wave']],
  ['arrows', ['arrow', 'leftarrow', 'uparrow', 'downarrow', 'leftrightarrow', 'chevron', 'homeplate', 'updownarrow', 'quadarrow', 'notchedarrow', 'stripedarrow', 'bentuparrow']],
  ['stars', ['star4', 'star', 'star6', 'star7', 'star8', 'star12']],
  ['callouts', ['callout', 'ovalcallout', 'rightcallout', 'leftcallout', 'downcallout', 'upcallout']],
  ['flowchart', ['terminator', 'document', 'delay', 'manualinput', 'manualop', 'merge']],
];

/** Every kind the editor inserts. */
export const SHAPE_KINDS = SHAPE_GROUPS.flatMap(([, kinds]) => kinds);

const round = (n) => Math.round(n * 100) / 100;

/**
 * The colours of a new shape: the program theme's accent, as a light fill and a line dark enough
 * to read on the paper (4.5 : 1), so a shape stands out on the page in every theme.
 */
export function shapeColors(accent, paper = '#ffffff') {
  const base = /^#[0-9a-f]{6}$/i.test(accent ?? '') ? accent : '#2f5496';
  const page = /^#[0-9a-f]{6}$/i.test(paper ?? '') ? paper : '#ffffff';
  const away = luminance(page) > 0.4 ? '#000000' : '#ffffff';
  let stroke = base;
  for (let i = 0; i < 12 && contrast(stroke, page) < 4.5; i += 1) stroke = mix(stroke, away, 0.15);
  // A fill that is the accent's tint, but never so close to the paper that it disappears.
  let amount = 0.78;
  let fill = mix(base, page, amount);
  while (amount > 0.4 && contrast(fill, page) < 1.25) { amount -= 0.06; fill = mix(base, page, amount); }
  return { fill, stroke };
}

/** The outline as an SVG path for a `w` × `h` box whose line is `sw` wide (the line stays inside). */
export function svgPath(path, w, h, sw) {
  const inset = Math.max(0, sw) / 2;
  const iw = Math.max(0, w - 2 * inset);
  const ih = Math.max(0, h - 2 * inset);
  let xNext = true;
  return path.split(/\s+/).map((token) => {
    const n = Number(token);
    if (Number.isNaN(n)) { xNext = true; return token; }
    const v = xNext ? inset + (n / 21600) * iw : inset + (n / 21600) * ih;
    xNext = !xNext;
    return String(round(v));
  }).join(' ');
}

/** The SVG picture of a shape (null for the box shapes: rectangles, ellipses, lines, text boxes). */
export function shapeSvg(kind, w, h, fill, stroke, sw) {
  const path = OUTLINES[kind];
  if (!path) return null;
  const width = Math.max(1, w);
  const height = Math.max(1, h);
  const line = stroke && sw > 0 ? ` stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"` : ' stroke="none"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path d="${svgPath(path, width, height, sw)}" fill="${fill || 'none'}"${line}/></svg>`;
}

/**
 * A small drawing of a shape for a button or a menu: the outline the page draws, in the program
 * theme's colours (the colours are inline, so it draws the same in the menu window).
 */
export function shapePreview(kind) {
  const shape = 'class="sp-shape" style="fill:color-mix(in srgb, var(--shape-tone, var(--accent)) 28%, var(--surface));stroke:var(--shape-tone, var(--accent))" stroke-width="1.5" stroke-linejoin="round"';
  const line = 'class="sp-line" style="stroke:var(--shape-tone, var(--tone-blue))" fill="none" stroke-width="2" stroke-linecap="round"';
  const body = {
    rect: `<rect x="3" y="6" width="26" height="18" ${shape}/>`,
    roundrect: `<rect x="3" y="6" width="26" height="18" rx="5" ${shape}/>`,
    ellipse: `<ellipse cx="16" cy="15" rx="13" ry="9" ${shape}/>`,
    line: `<path d="M3 15h26" ${line}/>`,
    textbox: `<rect x="3" y="6" width="26" height="18" class="sp-box" style="stroke:var(--accent)" fill="none" stroke-width="1.2" stroke-dasharray="3 2"/><path d="M8 12h16M8 17h11" ${line}/>`,
  }[kind] ?? (OUTLINES[kind] ? `<path transform="translate(3 3)" d="${svgPath(OUTLINES[kind], 26, 24, 1.5)}" ${shape}/>` : '');
  return body ? `<svg class="shape-preview" viewBox="0 0 32 30" width="20" height="19" aria-hidden="true">${body}</svg>` : '';
}

const asUrl = (svg) => `url("data:image/svg+xml,${svg.replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'")}")`;

/**
 * Draws an outlined shape from its data-* attributes (kind, size, colours): its outline and fill
 * become a picture behind the text and its own border goes clear. It is drawn again only when one
 * of those changes (or something set its own border or background again).
 */
const painted = new WeakMap();
export function paintShape(el) {
  const kind = el.dataset.shape;
  if (el.classList.contains('drawn')) { paintDrawn(el); return; }
  if (el.dataset.ix?.includes('"obj"') && needsDrawing(JSON.parse(el.dataset.ix))) { makeDrawn(el); return; }
  if (!OUTLINES[kind]) {
    if (painted.has(el)) {
      // It became a box shape: its own background and border again.
      painted.delete(el);
      el.style.background = el.dataset.fill || 'transparent';
      el.style.borderColor = el.dataset.stroke || '#404040';
    }
    return;
  }
  const w = Number(el.dataset.w) || el.offsetWidth * 0.75;
  const h = Number(el.dataset.h) || el.offsetHeight * 0.75;
  const sw = el.dataset.sw === undefined || el.dataset.sw === '' ? 1 : Number(el.dataset.sw);
  const stroke = el.dataset.stroke || '#404040';
  const key = [kind, w, h, el.dataset.fill, stroke, sw].join('|');
  if (painted.get(el) === key && el.style.borderColor === 'transparent' && el.style.backgroundImage.startsWith('url')) return;
  painted.set(el, key);
  el.style.background = `${asUrl(shapeSvg(kind, w, h, el.dataset.fill, stroke, sw))} 0 0 / 100% 100% no-repeat border-box`;
  el.style.borderColor = 'transparent';
}

/** Draws every outlined shape under `root` (see paintShape). */
export function paintShapes(root) {
  for (const el of root.querySelectorAll('.shape[data-shape]')) paintShape(el);
}
