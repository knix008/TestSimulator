// Ready-made parts of a page (the library's More items): cards, badges, buttons, steps, coupons …
// Each is a function that puts its elements in a box of its own size (px on a page whose shorter side
// is 1080); buildBlock() turns them into one group, scaled for the page. The library draws the same
// elements small, so a tile shows exactly what it adds. Colours: the brand's first, or the block's own.
import { makeElement, groupOf, walk, syncLineBox, bounds } from './model.js';

const INK = '#1f2430';
const MUTED = '#64748b';
const PALE = '#e2e8f0';

const text = (x, y, w, value, size, props = {}) => makeElement('text', { x, y, w, h: Math.ceil(size * 1.3 * String(value).split('\n').length + 2), text: value, size, color: INK, ...props });
const shape = (kind, x, y, w, h, fill, props = {}) => makeElement('shape', { shape: kind, x, y, w, h, fill, size: 20, ...props });
const card = (x, y, w, h, fill = '#ffffff', props = {}) => shape('roundrect', x, y, w, h, fill, { radius: 20, ...props });
const line = (x1, y1, x2, y2, stroke = PALE, strokeWidth = 3, props = {}) => makeElement('line', { x1, y1, x2, y2, stroke, strokeWidth, ...props });
const pic = (name, x, y, s, color, props = {}) => makeElement('icon', { icon: name, x, y, w: s, h: s, color, ...props });
const frame = (mask, x, y, w, h, props = {}) => makeElement('frame', { mask, x, y, w, h, ...props });
const gradient = (a, b, angle = 135) => ({ type: 'linear', angle, stops: [[0, a], [1, b]] });
const soft = { x: 0, y: 6, blur: 20, color: 'rgba(15,23,42,0.18)' };
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).flat();

const note = (fill) => ({ t }) => [shape('rect', 0, 0, 300, 300, fill, { text: t('sticky.text'), color: '#1f2937', size: 34, align: 'left', valign: 'top', shadow: soft })];

/** The blocks by family; each family fills its rows of four. */
export const BLOCK_GROUPS = {
  note: ['notePink', 'noteGreen', 'noteBlue', 'noteTape', 'memo', 'checklist', 'quote', 'notice'],
  button: ['button', 'buttonOutline', 'buttonIcon', 'pillTag', 'badgeNew', 'sale', 'priceTag', 'coupon'],
  card: ['photoCard', 'profile', 'statCard', 'priceCard', 'featureCard', 'review', 'contact', 'ticket'],
  info: ['steps', 'timeline', 'numberList', 'compare', 'progress', 'rating', 'calendar', 'dateBadge'],
  frame: ['phone', 'browser', 'laptop', 'polaroid', 'filmStrip', 'player', 'chat', 'search'],
  deco: ['titleDivider', 'ribbonTitle', 'underline', 'corners', 'glassCard', 'gradientPill', 'gradientRing', 'signature'],
};
export const BLOCK_IDS = Object.values(BLOCK_GROUPS).flat();

const BLOCKS = {
  // notes
  notePink: note('#fbcfe8'),
  noteGreen: note('#bbf7d0'),
  noteBlue: note('#bfdbfe'),
  noteTape: ({ t }) => [shape('rect', 0, 24, 300, 290, '#fef08a', { text: t('sticky.text'), color: '#1f2937', size: 34, shadow: soft }), shape('rect', 90, 0, 120, 46, '#94a3b8', { opacity: 0.55, rot: -3 })],
  memo: ({ t }) => [card(0, 0, 320, 340, '#ffffff', { radius: 10, stroke: PALE, strokeWidth: 2, shadow: soft }), shape('rect', 0, 0, 320, 54, '#f87171'), text(20, 10, 280, t('block.memo'), 26, { color: '#ffffff', bold: true }), ...range(5, (i) => line(24, 110 + i * 48, 296, 110 + i * 48, '#cbd5e1', 2))],
  checklist: ({ t, c }) => [card(0, 0, 380, 300, '#ffffff', { shadow: soft }), ...range(4, (i) => [card(28, 32 + i * 64, 38, 38, i < 2 ? c : '#ffffff', { radius: 8, stroke: c, strokeWidth: 3 }), ...(i < 2 ? [shape('check', 36, 42 + i * 64, 22, 18, '#ffffff')] : []), text(84, 34 + i * 64, 270, t('block.todoN', { n: i + 1 }), 24, { strike: i < 2, color: i < 2 ? MUTED : INK })])],
  quote: ({ t, c }) => [text(0, 0, 90, '“', 130, { color: c, bold: true, font: 'Georgia', h: 120 }), text(70, 60, 430, t('block.quote'), 34, { italic: true, h: 92 }), text(70, 170, 430, t('block.quoteBy'), 22, { color: MUTED })],
  notice: ({ t }) => [card(0, 0, 480, 120, '#fef3c7', { radius: 14 }), shape('rect', 0, 12, 10, 96, '#f59e0b'), pic('bell', 34, 36, 48, '#b45309'), text(104, 26, 350, t('block.notice'), 26, { bold: true, color: '#78350f' }), text(104, 64, 350, t('block.line'), 20, { color: '#92400e' })],
  // buttons and tags
  button: ({ t, c }) => [card(0, 0, 300, 90, c, { radius: 18, text: t('block.button'), color: '#ffffff', size: 32, bold: true, shadow: soft })],
  buttonOutline: ({ t, c }) => [card(0, 0, 300, 90, '#ffffff', { radius: 45, stroke: c, strokeWidth: 5, text: t('block.button'), color: c, size: 32, bold: true })],
  buttonIcon: ({ t, c }) => [shape('pill', 0, 0, 340, 90, c), text(40, 24, 210, t('block.more'), 32, { bold: true, color: '#ffffff', align: 'center' }), shape('ellipse', 260, 11, 68, 68, '#ffffff'), shape('arrowRight', 278, 31, 32, 28, c)],
  pillTag: ({ t, c }) => range(3, (i) => [shape('pill', i * 150, 0, 138, 56, [c, '#0ea5e9', '#22c55e'][i], { text: `#${t('block.tagN', { n: i + 1 })}`, color: '#ffffff', size: 23, bold: true })]),
  badgeNew: ({ c }) => [shape('badge', 0, 0, 220, 220, c, { text: 'NEW', color: '#ffffff', size: 48, bold: true, rot: -10 })],
  sale: () => [shape('burst', 0, 0, 260, 260, '#ef4444'), text(30, 72, 200, '50%', 64, { bold: true, color: '#ffffff', align: 'center' }), text(30, 146, 200, 'SALE', 34, { bold: true, color: '#fef08a', align: 'center' })],
  priceTag: ({ t }) => [shape('tag', 0, 0, 300, 130, '#f59e0b'), shape('ellipse', 236, 53, 24, 24, '#ffffff'), text(20, 36, 200, t('block.price'), 42, { bold: true, color: '#ffffff', align: 'center' })],
  coupon: ({ t, c }) => [shape('plaque', 0, 0, 480, 200, c), text(30, 34, 290, t('block.coupon'), 28, { color: '#ffffff' }), text(30, 78, 290, '20% OFF', 60, { bold: true, color: '#ffffff' }), line(345, 24, 345, 176, '#ffffff', 4, { dash: 'dash' }), pic('gift', 372, 60, 80, '#ffffff')],
  // cards
  photoCard: ({ t }) => [card(0, 0, 340, 420, '#ffffff', { shadow: soft }), frame('roundrect', 16, 16, 308, 250, { radius: 12 }), text(24, 288, 292, t('block.title'), 32, { bold: true }), text(24, 338, 292, t('block.line'), 22, { color: MUTED })],
  profile: ({ t, c }) => [card(0, 0, 340, 400, '#ffffff', { shadow: soft }), card(0, 0, 340, 130, c), frame('ellipse', 95, 50, 150, 150, { stroke: '#ffffff', strokeWidth: 8 }), text(20, 222, 300, t('block.person'), 34, { bold: true, align: 'center' }), text(20, 272, 300, t('block.job'), 22, { color: MUTED, align: 'center' }), ...range(3, (i) => shape('ellipse', 98 + i * 54, 324, 38, 38, ['#0ea5e9', '#ec4899', '#22c55e'][i]))],
  statCard: ({ t, c }) => [card(0, 0, 360, 230, '#ffffff', { shadow: soft }), text(30, 28, 300, t('block.stat'), 24, { color: MUTED }), text(30, 66, 300, '12,480', 64, { bold: true, color: c }), shape('triangle', 32, 172, 24, 20, '#16a34a'), text(66, 166, 270, '+18.2%', 24, { bold: true, color: '#16a34a' })],
  priceCard: ({ t, c }) => [card(0, 0, 340, 460, '#ffffff', { stroke: c, strokeWidth: 4 }), text(20, 30, 300, t('block.plan'), 28, { align: 'center', color: MUTED }), text(20, 74, 300, t('block.price'), 54, { align: 'center', bold: true, color: c }), ...range(3, (i) => [shape('check', 40, 180 + i * 50, 26, 22, '#22c55e'), text(84, 174 + i * 50, 230, t('block.featureN', { n: i + 1 }), 24)]), card(40, 364, 260, 66, c, { radius: 14, text: t('block.button'), color: '#ffffff', size: 26, bold: true })],
  featureCard: ({ t, c }) => [card(0, 0, 340, 300, '#ffffff', { shadow: soft }), card(28, 28, 84, 84, c, { radius: 22 }), pic('star', 46, 46, 48, '#ffffff'), text(28, 136, 284, t('block.title'), 32, { bold: true }), text(28, 186, 284, t('block.paragraph'), 21, { color: MUTED, h: 60 })],
  review: ({ t }) => [card(0, 0, 440, 260, '#ffffff', { shadow: soft }), ...range(5, (i) => shape('star', 28 + i * 40, 28, 32, 32, '#f59e0b')), text(28, 82, 384, t('block.review'), 26, { h: 70 }), frame('ellipse', 28, 176, 58, 58), text(102, 190, 300, t('block.person'), 24, { bold: true })],
  contact: ({ c }) => [['phone', '010-0000-0000'], ['mail', 'hello@example.com'], ['globe', 'example.com']].flatMap(([name, value], i) => [shape('ellipse', 0, i * 78, 60, 60, c), pic(name, 14, 14 + i * 78, 32, '#ffffff'), text(80, 13 + i * 78, 340, value, 26)]),
  ticket: ({ t, c }) => [card(0, 0, 520, 190, INK, { radius: 24 }), card(0, 0, 370, 190, c, { radius: 24 }), text(30, 28, 320, t('block.event'), 34, { bold: true, color: '#ffffff' }), text(30, 80, 320, '2027. 01. 01  19:00', 23, { color: '#ffffff' }), text(30, 126, 320, t('block.place'), 23, { color: '#ffffff' }), text(385, 44, 120, 'A-12', 38, { bold: true, color: '#ffffff', align: 'center' }), text(385, 106, 120, 'SEAT', 20, { color: '#cbd5e1', align: 'center' })],
  // information
  steps: ({ t, c }) => [line(60, 45, 540, 45, PALE, 6), ...range(4, (i) => [shape('ellipse', 15 + i * 160, 0, 90, 90, i < 2 ? c : '#cbd5e1', { text: `${i + 1}`, color: '#ffffff', size: 38, bold: true }), text(-15 + i * 160, 106, 150, t('block.stepN', { n: i + 1 }), 22, { align: 'center' })])],
  timeline: ({ t, c }) => [line(16, 14, 16, 330, PALE, 6), ...range(3, (i) => [shape('ellipse', 0, 8 + i * 118, 32, 32, c, { stroke: '#ffffff', strokeWidth: 5 }), text(58, 0 + i * 118, 340, `${2025 + i}`, 28, { bold: true, color: c }), text(58, 42 + i * 118, 340, t('block.line'), 22, { color: MUTED })])],
  numberList: ({ t, c }) => range(3, (i) => [card(0, i * 92, 70, 70, c, { radius: 16, text: `0${i + 1}`, color: '#ffffff', size: 30, bold: true, opacity: 1 - i * 0.2 }), text(92, 2 + i * 92, 340, t('block.title'), 26, { bold: true }), text(92, 38 + i * 92, 340, t('block.line'), 20, { color: MUTED })]),
  compare: ({ t }) => [card(0, 0, 230, 290, '#dcfce7'), card(250, 0, 230, 290, '#fee2e2'), text(10, 22, 210, t('block.good'), 28, { bold: true, color: '#15803d', align: 'center' }), text(260, 22, 210, t('block.bad'), 28, { bold: true, color: '#b91c1c', align: 'center' }), ...range(3, (i) => [shape('check', 24, 92 + i * 60, 26, 22, '#16a34a'), line(62, 104 + i * 60, 204, 104 + i * 60, '#86efac', 8), shape('multiply', 276, 92 + i * 60, 22, 22, '#dc2626'), line(312, 104 + i * 60, 454, 104 + i * 60, '#fca5a5', 8)])],
  progress: ({ t, c }) => range(3, (i) => [text(0, i * 84, 300, t('block.skillN', { n: i + 1 }), 24, { bold: true }), text(320, i * 84, 120, `${[90, 70, 45][i]}%`, 24, { align: 'right', color: MUTED }), shape('pill', 0, 42 + i * 84, 440, 20, PALE), shape('pill', 0, 42 + i * 84, 440 * [0.9, 0.7, 0.45][i], 20, [c, '#0ea5e9', '#f59e0b'][i])]),
  rating: () => range(5, (i) => shape('star', i * 78, 0, 68, 68, i < 4 ? '#f59e0b' : '#d5dbe5')),
  calendar: ({ t, c }) => [card(0, 0, 400, 370, '#ffffff', { shadow: soft }), card(0, 0, 400, 78, c, { text: t('block.month'), color: '#ffffff', size: 32, bold: true }), ...range(31, (i) => { const x = 18 + ((i + 4) % 7) * 52; const y = 94 + Math.floor((i + 4) / 7) * 52; return [...(i === 14 ? [shape('ellipse', x + 4, y, 44, 44, c)] : []), text(x, y + 7, 52, `${i + 1}`, 22, { align: 'center', color: i === 14 ? '#ffffff' : INK, h: 30 })]; })],
  dateBadge: () => [card(0, 0, 170, 190, '#ffffff', { shadow: soft }), card(0, 0, 170, 56, '#ef4444', { text: 'JAN', color: '#ffffff', size: 28, bold: true }), text(10, 72, 150, '01', 76, { bold: true, align: 'center' })],
  // frames for pictures
  phone: () => [card(0, 0, 250, 500, INK, { radius: 38 }), frame('roundrect', 13, 13, 224, 474, { radius: 27 }), shape('pill', 82, 26, 86, 20, INK)],
  browser: () => [card(0, 0, 560, 380, '#ffffff', { radius: 16, stroke: '#cbd5e1', strokeWidth: 3, shadow: soft }), shape('rect', 3, 52, 554, 3, '#cbd5e1'), ...range(3, (i) => shape('ellipse', 20 + i * 28, 18, 18, 18, ['#ef4444', '#f59e0b', '#22c55e'][i])), shape('pill', 124, 12, 410, 30, '#eef2f7'), frame('rect', 3, 55, 554, 306)],
  laptop: () => [card(60, 0, 480, 310, INK, { radius: 18 }), frame('rect', 76, 16, 448, 276), shape('trapezoid', 0, 310, 600, 30, '#94a3b8'), shape('pill', 250, 310, 100, 10, '#64748b')],
  polaroid: ({ t }) => [shape('rect', 0, 0, 320, 380, '#ffffff', { shadow: soft }), frame('rect', 20, 20, 280, 270), text(20, 312, 280, t('block.memory'), 28, { align: 'center', italic: true })],
  filmStrip: () => [shape('rect', 0, 0, 620, 210, INK), ...range(13, (i) => [card(14 + i * 46, 12, 26, 18, '#ffffff', { radius: 4 }), card(14 + i * 46, 180, 26, 18, '#ffffff', { radius: 4 })]), ...range(3, (i) => frame('rect', 14 + i * 200, 42, 192, 126))],
  player: ({ t, c }) => [card(0, 0, 520, 150, INK, { radius: 26 }), frame('roundrect', 18, 18, 114, 114, { radius: 14 }), text(154, 22, 340, t('block.song'), 27, { bold: true, color: '#ffffff' }), shape('pill', 154, 74, 340, 9, '#475569'), shape('pill', 154, 74, 140, 9, c), shape('triangle', 306, 100, 28, 30, '#ffffff', { rot: 90 })],
  chat: ({ t, c }) => [card(0, 0, 330, 82, PALE, { radius: 30, text: t('block.hello'), color: INK, size: 26 }), card(130, 102, 330, 82, c, { radius: 30, text: t('block.reply'), color: '#ffffff', size: 26 }), card(0, 204, 170, 72, PALE, { radius: 30 }), ...range(3, (i) => shape('ellipse', 44 + i * 32, 231, 18, 18, '#94a3b8'))],
  search: ({ t, c }) => [shape('pill', 0, 0, 520, 84, '#ffffff', { stroke: '#cbd5e1', strokeWidth: 3, shadow: soft }), pic('search', 28, 24, 36, MUTED), text(82, 23, 280, t('block.search'), 26, { color: '#94a3b8' }), shape('ellipse', 444, 8, 68, 68, c), shape('arrowRight', 462, 29, 32, 26, '#ffffff')],
  // decoration
  titleDivider: ({ t, c }) => [line(0, 28, 150, 28, c, 5), text(160, 6, 220, t('block.title'), 34, { bold: true, align: 'center' }), line(390, 28, 540, 28, c, 5)],
  ribbonTitle: ({ t, c }) => [shape('ribbon', 0, 0, 480, 100, c, { text: t('block.title'), color: '#ffffff', size: 40, bold: true })],
  underline: ({ t }) => [shape('pill', 0, 46, 380, 26, '#fde047', { rot: -1 }), text(10, 0, 360, t('block.title'), 52, { bold: true, align: 'center' })],
  corners: ({ c }) => [shape('halfFrame', 0, 0, 90, 90, c), shape('halfFrame', 330, 0, 90, 90, c, { flipX: true }), shape('halfFrame', 0, 210, 90, 90, c, { flipY: true }), shape('halfFrame', 330, 210, 90, 90, c, { flipX: true, flipY: true })],
  glassCard: () => [shape('ellipse', 0, 0, 190, 190, gradient('#f472b6', '#f59e0b')), shape('ellipse', 260, 130, 170, 170, gradient('#38bdf8', '#6366f1')), card(50, 60, 330, 190, '#ffffff', { radius: 28, opacity: 0.62, stroke: '#ffffff', strokeWidth: 3 })],
  gradientPill: () => [shape('pill', 0, 0, 420, 120, gradient('#0ea5e9', '#22c55e', 0))],
  gradientRing: () => [shape('ring', 0, 0, 320, 320, gradient('#f43f5e', '#8b5cf6'))],
  signature: ({ t }) => [text(0, 0, 60, '×', 46, { color: MUTED }), line(46, 62, 440, 62, INK, 3), text(46, 74, 394, t('block.signature'), 22, { color: MUTED, align: 'center' })],
};

/** The elements of a block in its own box, and that box. `t` gives its words, `color` its main colour. */
export function blockElements(id, { t, color } = {}) {
  const elements = BLOCKS[id]({ t, c: color || '#6d28d9' });
  for (const el of elements) if (el.type === 'line') syncLineBox(el);
  return elements;
}

/** A block as one group (or its only element), `k` times its size, ready for a page. */
export function buildBlock(id, { t, color, k = 1 }) {
  const elements = blockElements(id, { t, color });
  walk(elements, (el) => {
    for (const key of ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'size', 'radius', 'strokeWidth']) if (typeof el[key] === 'number' && !(el.type === 'icon' && key === 'strokeWidth')) el[key] *= k;
    if (el.shadow) for (const key of ['x', 'y', 'blur']) el.shadow[key] *= k;
    if (el.type === 'line') syncLineBox(el);
  });
  return elements.length === 1 ? elements[0] : groupOf(elements);
}

/** The box around a block's elements (the tile's picture fits it). */
export function blockBox(elements) {
  const all = elements.map((el) => bounds(el));
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
}
