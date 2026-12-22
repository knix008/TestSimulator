// The coloured pictures of the library, the property panel and the menus. Colours come from the
// theme: --t is a hue of the palette (lighter or deeper with the theme), and .tint (design.css) mixes
// it with the theme's accent, so every theme has its own set.
import { escapeHtml } from './dom.js';
import { t, getLanguage } from '../i18n.js';
import { shapePath } from '../design/shapes.js';
import { GRAPHIC_ICONS } from '../design/library.js';
import { chartSample, chartSvg } from '../design/charts.js';
import { makeElement } from '../design/model.js';
import { elementsSvg } from '../design/render.js';
import { blockElements, blockBox } from '../design/blocks.js';

const TONES = ['blue', 'orange', 'green', 'pink', 'purple', 'teal', 'red', 'amber', 'sky', 'indigo', 'cyan', 'yellow'];
/** The hue of the i-th picture of a set. */
export const toneStyle = (i) => `--t:var(--tone-${TONES[((i % TONES.length) + TONES.length) % TONES.length]})`;
const hash = (id) => { let h = 5; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

const svg = (viewBox, size, i, body, cls = '', height = size) => `<svg class="tint ${cls}" viewBox="${viewBox}" width="${size}" height="${height}" style="${toneStyle(i)}" aria-hidden="true">${body}</svg>`;

/** A shape: a clear outline over a lighter fill of the same hue. */
export const shapePicture = (id, size = 26, i = hash(id)) => svg('-1.2 -1.2 26.4 26.4', size, i, `<path class="tint-fill" fill-rule="evenodd" d="${shapePath(id, 24, 24, id === 'roundrect' ? 5 : 0)}"/>`);

/** A picture frame: a small landscape in the frame's shape. */
export const framePicture = (id, size = 30, i = hash(id)) => {
  const d = shapePath(id, 24, 24, id === 'roundrect' ? 5 : 0);
  return svg('-1.2 -1.2 26.4 26.4', size, i, `<defs><clipPath id="fp-${id}"><path d="${d}" clip-rule="evenodd"/></clipPath></defs><g clip-path="url(#fp-${id})"><rect width="24" height="24" fill="#bfe4ff"/><circle cx="16.5" cy="7.5" r="2.8" fill="#ffc83d"/><path d="M0 18L8 9.5L14 16L17.5 12.5L24 19V24H0Z" fill="#3aa76d"/><path d="M0 20.5L8 16L24 21V24H0Z" fill="#23804f"/></g><path class="tint-line" d="${d}"/>`);
};

export const graphicPicture = (name, size = 26, i = hash(name)) => svg('0 0 24 24', size, i, `<g class="tint-icon">${GRAPHIC_ICONS[name] ?? ''}</g>`);

/** A line preset [start cap, end cap, dash, route]. */
export function linePicture([start, end, dash, curve], i = 0) {
  const d = curve === 'elbow' ? 'M4 22H22V8H40' : curve === 'curve' ? 'M4 22C16 22 24 6 40 8' : 'M4 15H40';
  const dashes = dash === 'dash' ? '6 4' : dash === 'dot' ? '1 4' : dash === 'longDash' ? '10 4' : '';
  const cap = (kind, x, y, dir) => ({
    arrow: `<path d="M${x - 6 * dir} ${y - 5}L${x} ${y}L${x - 6 * dir} ${y + 5}" fill="none" stroke="currentColor" stroke-width="2.4"/>`,
    triangle: `<path d="M${x - 7 * dir} ${y - 5}L${x} ${y}L${x - 7 * dir} ${y + 5}z" fill="currentColor"/>`,
    circle: `<circle cx="${x}" cy="${y}" r="3.5" fill="currentColor"/>`,
    square: `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" fill="currentColor"/>`,
    bar: `<path d="M${x} ${y - 6}V${y + 6}" stroke="currentColor" stroke-width="2.4"/>`,
  }[kind] ?? '');
  const [sx, sy, ex, ey] = curve === 'straight' ? [4, 15, 40, 15] : [4, 22, 40, 8];
  return svg('0 1 44 28', 40, i, `<path d="${d}" fill="none" stroke="currentColor" stroke-width="3.2" ${dashes ? `stroke-dasharray="${dashes}"` : ''} stroke-linecap="round"/>${cap(start, sx, sy, -1)}${cap(end, ex, ey, 1)}`, '', 27);
}

const chartCache = new Map();
/** A chart kind drawn small, with no text, from the data a new one starts with. */
export function chartPicture(kind, size = 38) {
  if (!chartCache.has(kind)) {
    const sample = chartSample(kind);
    const from = hash(kind);
    const el = { ...makeElement('chart'), chart: kind, mini: true, w: 60, h: 46, labels: sample.values[0].map(() => ''), series: sample.values.map((values) => ({ name: '', values })), colors: [0, 1, 2, 3, 4, 5].map((k) => `var(--tone-${TONES[(from + k) % TONES.length]})`), color: 'var(--muted)', grid: false, legend: false, values: false, title: '', bg: '' };
    chartCache.set(kind, chartSvg(el));
  }
  return `<svg class="chart-picture" viewBox="0 0 60 46" width="${size}" height="${Math.round((size * 46) / 60)}" aria-hidden="true">${chartCache.get(kind)}</svg>`;
}

const blockCache = new Map();
/** A ready-made block drawn small: the very elements it adds. */
export function blockPicture(id, color) {
  const key = `${id}|${getLanguage()}|${color ?? ''}`;
  if (!blockCache.has(key)) {
    const elements = blockElements(id, { t, color });
    const box = blockBox(elements);
    const pad = Math.max(box.w, box.h) * 0.03;
    blockCache.set(key, elementsSvg(elements, { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }).replace('<svg ', `<svg class="block-picture" aria-hidden="true" data-block="${escapeHtml(id)}" `));
  }
  return blockCache.get(key);
}
