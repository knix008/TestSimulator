// Image library catalogue (package cliplib). DOM-free: categories, items, search and the grid
// column rule. Every category holds a multiple of 24 items, so with the supported column counts
// (3, 4, 6, 8 — all divide 24) every category fills its rows completely.
import { emoticonItems, handHeartItems } from './emoticons.js';
import { PART_A } from './clipartA.js';
import { PART_B } from './clipartB.js';
import { DECOR } from './decor.js';

/** Column counts the dock uses; every category count is a multiple of their LCM (24). */
export const COLUMN_STEPS = [3, 4, 6, 8, 12];
export const ROW_UNIT = 24;
/** Smallest tile edge (px) before the dock drops to fewer columns. */
export const MIN_TILE = 22;   // small tiles: emoticons and icons were shown far too big (user, twice) — 8 columns at the default width

// [id, ko, en, icon item id, builder]
const CATS = [
  ['emoticons', '이모티콘', 'Emoticons', 'emo-smile', emoticonItems],
  ['hands', '손·하트', 'Hands & Hearts', 'hh-heart-red', handHeartItems],
  ['people', '사람·비즈니스', 'People & Business', 'people-presenter', PART_A.people],
  ['office', '사무·교육', 'Workplace & Education', 'office-laptop', PART_A.office],
  ['charts', '차트·데이터', 'Charts & Data', 'charts-bar-up', PART_A.charts],
  ['nature', '자연', 'Nature', 'nature-tree', PART_A.nature],
  ['weather', '날씨', 'Weather', 'weather-partly-cloudy', PART_A.weather],
  ['holidays', '계절·기념일', 'Seasons & Holidays', 'holidays-xmas-tree', PART_A.holidays],
  ['food', '음식·음료', 'Food & Drink', 'food-burger', PART_B.food],
  ['travel', '여행·교통', 'Travel & Transport', 'travel-plane', PART_B.travel],
  ['animals', '동물', 'Animals', 'animals-cat', PART_B.animals],
  ['science', '과학·기술', 'Science & Tech', 'science-atom', PART_B.science],
  ['medical', '의료·건강', 'Medical & Health', 'medical-heartbeat', PART_B.medical],
  ['sports', '스포츠', 'Sports', 'sports-soccer', PART_B.sports],
  ['music', '음악·예술', 'Music & Arts', 'music-note', PART_B.music],
  ['badges', '배지·도장', 'Badges & Stamps', 'badges-new', DECOR.badges],
  ['frames', '액자·테두리', 'Frames & Borders', 'frames-gold', DECOR.frames],
  ['backgrounds', '배경', 'Backgrounds', 'backgrounds-sunset-grad', DECOR.backgrounds],
  ['arrows', '화살표·말풍선', 'Arrows & Callouts', 'arrows-right', DECOR.arrows],
  ['dividers', '구분선·장식', 'Dividers & Ornaments', 'dividers-heart', DECOR.dividers],
  ['stickers', '스티커', 'Stickers', 'stickers-st-star', DECOR.stickers],
  ['icons', '단색 아이콘(도형)', 'Icons (Editable Shapes)', 'icons-mono-rocket', DECOR.monoIcons],
];

let _items = null, _cats = null;
function build() {
  if (_items) return;
  _items = []; _cats = [];
  for (const [id, ko, en, iconId, fn] of CATS) {
    const list = fn().map((x) => {
      const fullId = x.id.startsWith(`${id}-`) || /^(emo|hh)-/.test(x.id) ? x.id : `${id}-${x.id}`;
      const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(x.svg);
      return { ...x, id: fullId, cat: id, w: vb ? +vb[1] : 100, h: vb ? +vb[2] : 100, kind: x.kind || (id === 'backgrounds' ? 'bg' : 'clip') };
    });
    _cats.push({ id, ko, en, icon: iconId, count: list.length });
    _items.push(...list);
  }
}
/** All categories: { id, ko, en, icon (item id), count }. */
export function categories() { build(); return _cats; }
/** All items: { id, cat, ko, en, kw, svg, w, h, kind: 'clip'|'bg'|'frame'|'divider', mono? }. */
export function allItems() { build(); return _items; }
export const ITEMS = new Proxy([], { get: (_, k) => { build(); const v = _items[k]; return typeof v === 'function' ? v.bind(_items) : v; } });
export function itemById(id) { build(); return _items.find((x) => x.id === id) || null; }
export function catName(cat, lang) { const c = categories().find((x) => x.id === cat); return c ? (lang === 'en' ? c.en : c.ko) : cat; }
export function itemName(it, lang) { return lang === 'en' ? it.en : it.ko; }

/** Searches Korean / English names, keywords and the category name. Words must all match. */
export function search(query, items = allItems()) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((it) => {
    const hay = `${it.ko} ${it.en} ${it.kw} ${catName(it.cat, 'ko')} ${catName(it.cat, 'en')} ${it.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Column count for a grid this wide (px): the largest supported step with tiles ≥ MIN_TILE. */
export function columnsFor(width, gap = 4) {
  let best = COLUMN_STEPS[0];
  for (const c of COLUMN_STEPS) if ((width - gap * (c - 1)) / c >= MIN_TILE) best = c;
  return best;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/**
 * Grid placement for n tiles in `cols` columns with no empty slots: full rows take
 * `span = L / cols` sub-columns each, the tiles of a partial last row are stretched to share the
 * whole row. Returns { sub: L (sub-columns of the grid), spans: number[] (per tile) }.
 */
export function layoutRow(n, cols) {
  const rest = n % cols;
  if (!rest) return { sub: cols, spans: Array(n).fill(1) };
  const L = (cols * rest) / gcd(cols, rest);
  return { sub: L, spans: [...Array(n - rest).fill(L / cols), ...Array(rest).fill(L / rest)] };
}
/** Data URL of an item's SVG (for <img>). */
export function svgUrl(it) { return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(it.svg)}`; }
