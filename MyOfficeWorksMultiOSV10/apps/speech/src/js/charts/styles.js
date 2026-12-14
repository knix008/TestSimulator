// package charts: Chart Styles (visual presets), Change Colors palettes (from the theme accents)
// and Quick Layouts (element presets) of the Chart Design tab.
import { shade, mix } from './util.js';

// ── Change Colors ──
export const COLOR_SETS = [
  { id: 'colorful1', ko: '다양한 색상표 1', en: 'Colorful Palette 1', mono: false, order: [0, 1, 2, 3, 4, 5] },
  { id: 'colorful2', ko: '다양한 색상표 2', en: 'Colorful Palette 2', mono: false, order: [1, 3, 5, 0, 2, 4] },
  { id: 'colorful3', ko: '다양한 색상표 3', en: 'Colorful Palette 3', mono: false, order: [2, 4, 0, 5, 1, 3] },
  { id: 'colorful4', ko: '다양한 색상표 4', en: 'Colorful Palette 4', mono: false, order: [5, 4, 3, 2, 1, 0] },
  ...[0, 1, 2, 3, 4, 5].map((a) => ({ id: `mono${a + 1}`, ko: `단색 색상표 ${a + 1}`, en: `Monochromatic Palette ${a + 1}`, mono: true, accent: a, dir: 1 })),
  ...[0, 1, 2, 3, 4, 5].map((a) => ({ id: `mono${a + 7}`, ko: `단색 색상표 ${a + 7}`, en: `Monochromatic Palette ${a + 7}`, mono: true, accent: a, dir: -1 })),
  { id: 'mono13', ko: '단색 색상표 13', en: 'Monochromatic Palette 13', mono: true, gray: true, dir: 1 },
];

/** The series colours of a colour set from the theme accents (n colours). */
export function paletteFor(id, accents, n = 6) {
  const acc = accents && accents.length ? accents : ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];
  const set = COLOR_SETS.find((s) => s.id === id) || COLOR_SETS[0];
  const count = Math.max(1, n);
  if (!set.mono) {
    const base = set.order.map((i) => acc[i % acc.length]);
    const out = [];
    for (let i = 0; i < count; i++) {
      const round = Math.floor(i / base.length);
      const c = base[i % base.length];
      out.push(round === 0 ? c : shade(c, round % 2 ? -0.25 * Math.ceil(round / 2) : 0.3 * Math.ceil(round / 2)));
    }
    return out;
  }
  const c = set.gray ? '#7f7f7f' : acc[set.accent % acc.length];
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);   // 0..1
    const k = set.dir > 0 ? -0.45 + t * 1.05 : 0.6 - t * 1.05;
    out.push(k >= 0 ? shade(c, Math.min(0.75, k)) : shade(c, Math.max(-0.6, k)));
  }
  return out;
}

// ── Chart Styles ──
// bg: background; grid: value gridlines look; fill: series fill treatment; outline: white bar
// outlines; shadow; labels: show data labels by default; dark: light text on dark background.
export const CHART_STYLES = [
  null,
  { id: 1, bg: 'none', grid: 'major', fill: 'solid' },
  { id: 2, bg: 'none', grid: 'major', fill: 'solid', labels: true, gap: 50 },
  { id: 3, bg: 'none', grid: 'major', fill: 'pattern' },
  { id: 4, bg: 'none', grid: 'none', fill: 'solid', axisLine: true },
  { id: 5, bg: 'light', grid: 'major', fill: 'solid', shadow: true },
  { id: 6, bg: 'none', grid: 'dashed', fill: 'outline' },
  { id: 7, bg: 'none', grid: 'major', fill: 'gradient', outline: true },
  { id: 8, bg: 'dark', grid: 'major', fill: 'solid', dark: true },
  { id: 9, bg: 'dark', grid: 'major', fill: 'gradient', dark: true, labels: true },
  { id: 10, bg: 'none', grid: 'major', fill: 'solid', outline: true, round: true },
  { id: 11, bg: 'gradient', grid: 'none', fill: 'solid', shadow: true },
  { id: 12, bg: 'tint', grid: 'major', fill: 'solid', gap: 60 },
  { id: 13, bg: 'none', grid: 'minor', fill: 'light' },
  { id: 14, bg: 'dark', grid: 'none', fill: 'gradient', dark: true, shadow: true, gap: 40 },
  { id: 15, bg: 'tint', grid: 'dashed', fill: 'outline', labels: true },
  { id: 16, bg: 'none', grid: 'major', fill: 'solid', glow: true },
];
export const styleOf = (n) => CHART_STYLES[Math.min(16, Math.max(1, Math.round(+n || 2)))] || CHART_STYLES[2];

/** Background colour of a style (null = transparent). */
export function styleBackground(st, accent1, text) {
  switch (st.bg) {
    case 'light': return '#f2f2f2';
    case 'dark': return '#262626';
    case 'tint': return mix('#ffffff', accent1 || '#4472C4', 0.08);
    case 'gradient': return 'gradient';
    default: return null;
  }
  void text;
}

// ── Quick Layouts ──
const L = (axes, rest) => ({ axes, ...rest });
export const QUICK_LAYOUTS = [
  { id: 1, ko: '레이아웃 1', en: 'Layout 1', set: L({ x: { title: '' }, y: { title: '', majorGrid: true } }, { titleOn: true, legend: 'right', labels: false, dataTable: false }) },
  { id: 2, ko: '레이아웃 2', en: 'Layout 2', set: L({ x: { title: '' }, y: { title: '', show: false, majorGrid: false } }, { titleOn: true, legend: 'top', labels: true, labelPos: 'outEnd', dataTable: false }) },
  { id: 3, ko: '레이아웃 3', en: 'Layout 3', set: L({ x: { title: '' }, y: { title: '', majorGrid: true } }, { titleOn: true, legend: 'bottom', labels: false, dataTable: false }) },
  { id: 4, ko: '레이아웃 4', en: 'Layout 4', set: L({ x: { title: '' }, y: { title: '', majorGrid: false, show: false } }, { titleOn: false, legend: 'bottom', labels: true, labelPos: 'outEnd', dataTable: false }) },
  { id: 5, ko: '레이아웃 5', en: 'Layout 5', set: L({ x: { title: '' }, y: { title: 'Axis Title', majorGrid: true } }, { titleOn: true, legend: 'none', labels: false, dataTable: true }) },
  { id: 6, ko: '레이아웃 6', en: 'Layout 6', set: L({ x: { title: '' }, y: { title: 'Axis Title', majorGrid: true } }, { titleOn: true, legend: 'none', labels: false, dataTable: false }) },
  { id: 7, ko: '레이아웃 7', en: 'Layout 7', set: L({ x: { title: 'Axis Title' }, y: { title: 'Axis Title', majorGrid: true, minorGrid: true } }, { titleOn: false, legend: 'right', labels: false, dataTable: false }) },
  { id: 8, ko: '레이아웃 8', en: 'Layout 8', set: L({ x: { title: 'Axis Title' }, y: { title: 'Axis Title', majorGrid: false } }, { titleOn: true, legend: 'none', labels: false, dataTable: false, gap: 0 }) },
  { id: 9, ko: '레이아웃 9', en: 'Layout 9', set: L({ x: { title: 'Axis Title' }, y: { title: 'Axis Title', majorGrid: true } }, { titleOn: true, legend: 'right', labels: false, dataTable: false }) },
  { id: 10, ko: '레이아웃 10', en: 'Layout 10', set: L({ x: { title: '' }, y: { title: '', majorGrid: true } }, { titleOn: true, legend: 'right', labels: true, labelPos: 'inEnd', dataTable: false, gap: 50 }) },
  { id: 11, ko: '레이아웃 11', en: 'Layout 11', set: L({ x: { title: '' }, y: { title: '', majorGrid: false } }, { titleOn: false, legend: 'topRight', labels: false, dataTable: false }) },
];

/** Apply a Quick Layout to a chart model in place. defaultTitle: the title to use when the layout shows one. */
export function applyQuickLayout(c, id, defaultTitle = 'Chart Title') {
  const q = QUICK_LAYOUTS.find((x) => x.id === +id);
  if (!q) return c;
  const s = q.set;
  c.axes ||= {};
  for (const k of ['x', 'y']) c.axes[k] = { ...(c.axes[k] || {}), ...s.axes[k] };
  if (s.axes.y.show === undefined) c.axes.y.show = true;
  if (s.axes.x.show === undefined) c.axes.x.show = true;
  c.gridlines = !!c.axes.y.majorGrid;
  c.title = s.titleOn ? (c.title || defaultTitle) : '';
  c.legend = s.legend;
  c.dataLabels = { ...(c.dataLabels || {}), show: !!s.labels, ...(s.labelPos ? { position: s.labelPos } : {}) };
  c.labels = !!s.labels;
  c.dataTable = { ...(c.dataTable || {}), show: !!s.dataTable, legendKeys: true };
  if (s.gap != null) c.gapWidth = s.gap; else delete c.gapWidth;
  c.quickLayout = q.id;
  return c;
}
