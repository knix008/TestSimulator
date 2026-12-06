// The Plot workbench's tab: a chart object drawn as SVG in the middle of the window (it follows the document: a
// changed cell or property redraws it), with a bar for adding series, labels, axes, grid, legend, saving and
// printing, and the values under the pointer. svgToPng turns a chart's SVG into PNG bytes (saving, printing).
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { chartSvg, chartScales } from './chart.js';

const CSS = `
.pl-view { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--bg); color: var(--text); font-size: 13px; }
.pl-bar { display: flex; align-items: center; gap: 4px; padding: 4px 8px; background: var(--panel); border-bottom: 1px solid var(--border); flex: none; min-height: 34px; box-sizing: border-box; flex-wrap: wrap; }
.pl-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; margin-right: 8px; white-space: nowrap; }
.pl-title .icon, .pl-btn .icon { width: 18px; height: 18px; }
.pl-btn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: inherit; cursor: pointer; white-space: nowrap; font: inherit; }
.pl-btn:hover { background: var(--hover); border-color: var(--border); }
.pl-btn.on { background: var(--hover); border-color: var(--border); }
.pl-sep { width: 1px; height: 20px; background: var(--border); margin: 0 4px; }
.pl-grow { flex: 1; }
.pl-status { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.pl-stage { flex: 1; min-height: 0; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 12px; box-sizing: border-box; background: var(--surface); }
.pl-stage svg { max-width: 100%; max-height: 100%; height: auto; box-shadow: 0 2px 14px rgba(0,0,0,.25); border-radius: 4px; }
.pl-empty { color: var(--muted); text-align: center; max-width: 460px; line-height: 1.6; }
`;
let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const el = document.createElement('style');
  el.dataset.plotView = '';
  el.textContent = CSS;
  document.head.append(el);
}

const BUTTONS = [
  ['plot.series', 'plotAddSeries', '계열 추가', 'Add series'],
  ['plot.labels', 'plotLabels', '이름', 'Labels'],
  ['plot.axes', 'plotAxes', '축', 'Axes'],
  ['plot.grid', 'plotGrid', '격자', 'Grid'],
  ['plot.legend', 'plotLegend', '범례', 'Legend'],
  '-',
  ['plot.save', 'plotSave', '저장', 'Save'],
  ['plot.print', 'plotPrint', '인쇄', 'Print'],
];

let current = null;
/** The chart of the open plot tab, or null. */
export const openChart = () => (current?.root?.isConnected ? current.name : null);

/** PNG bytes of an SVG text (scale: device pixels per SVG pixel). */
export async function svgToPng(svg, scale = 1) {
  const w = Number(/\bwidth="([\d.]+)"/.exec(svg)?.[1] ?? 800); const h = Number(/\bheight="([\d.]+)"/.exec(svg)?.[1] ?? 500);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('the chart could not be drawn')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

export class PlotView {
  constructor(host, { app, name }) {
    addStyle();
    this.host = host; this.app = app; this.name = name;
    current = this;
    this.root = document.createElement('div');
    this.root.className = 'pl-view';
    host.append(this.root);
    this.build();
    const doc = app.doc();
    this.off = doc?.on ? doc.on(() => this.schedule()) : null;
    this.timer = setInterval(() => this.refresh(), 400);
    this.refresh(true);
  }

  t(ko, en) { return this.app?.lang?.() === 'ko' ? ko : en; }

  build() {
    const o = this.app.doc()?.get(this.name);
    const bar = BUTTONS.map((b) => (b === '-' ? '<span class="pl-sep"></span>' : `<button class="pl-btn" data-pl="${b[0]}" title="${escapeHtml(this.t(b[2], b[3]))}">${icon(b[1])}<span>${escapeHtml(this.t(b[2], b[3]))}</span></button>`)).join('');
    this.root.innerHTML = `<div class="pl-bar"><span class="pl-title">${icon('plotChart')}<span data-pl-name>${escapeHtml(o?.label ?? this.name)}</span></span>${bar}<span class="pl-grow"></span><span class="pl-status" role="status"></span></div><div class="pl-stage"></div>`;
    this.stage = this.root.querySelector('.pl-stage');
    this.status = this.root.querySelector('.pl-status');
    this.root.addEventListener('click', (e) => { const b = e.target.closest('[data-pl]'); if (b) this.app.run?.(b.dataset.pl); });
    this.stage.addEventListener('pointermove', (e) => this.hover(e));
    this.stage.addEventListener('pointerleave', () => { this.status.textContent = this.summary ?? ''; });
  }

  schedule() { clearTimeout(this.soon); this.soon = setTimeout(() => this.refresh(), 60); }

  /** Draws the chart again when its result changed (a recompute makes a new one). */
  refresh(force = false) {
    if (!this.root?.isConnected) return;
    const doc = this.app.doc();
    const o = doc?.get(this.name);
    const r = doc?.results.get(this.name);
    for (const b of this.root.querySelectorAll('[data-pl="plot.grid"], [data-pl="plot.legend"]')) b.classList.toggle('on', o?.props[b.dataset.pl === 'plot.grid' ? 'Grid' : 'Legend'] !== false);
    if (!force && r === this.shown) return;
    this.shown = r;
    const label = this.root.querySelector('[data-pl-name]');
    if (label && o) label.textContent = o.label;
    if (!r?.chart) {
      this.stage.innerHTML = `<div class="pl-empty">${icon('plotChart')}<p>${escapeHtml(r?.error ? `${this.t('오류', 'Error')}: ${r.error}` : this.t('계산 중…', 'Computing…'))}</p></div>`;
      return;
    }
    if (!r.chart.series.length) {
      this.stage.innerHTML = `<div class="pl-empty">${icon('plotChart')}<p>${escapeHtml(this.t('계열이 없습니다. 계열 추가로 수식이나 값을 넣거나, 스프레드시트에서 그래프를 만드세요.', 'No series yet. Add series with a formula or values, or make a chart from a spreadsheet.'))}</p></div>`;
      this.summary = '';
      this.status.textContent = '';
      return;
    }
    this.stage.innerHTML = chartSvg(r.chart);
    this.summary = this.t(`계열 ${r.chart.series.length}개 · 점 ${r.info?.points ?? 0}개`, `${r.chart.series.length} series · ${r.info?.points ?? 0} points`);
    this.status.textContent = this.summary;
  }

  hover(e) {
    const svg = this.stage.querySelector('svg');
    const chart = this.shown?.chart;
    const box = svg?.querySelector('clipPath rect');
    if (!svg || !chart || !box) return;
    const r = svg.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * chart.width; const sy = ((e.clientY - r.top) / r.height) * chart.height;
    const bx = Number(box.getAttribute('x')); const by = Number(box.getAttribute('y')); const bw = Number(box.getAttribute('width')); const bh = Number(box.getAttribute('height'));
    if (sx < bx || sx > bx + bw || sy < by || sy > by + bh) { this.status.textContent = this.summary ?? ''; return; }
    // The nearest drawn point of any series, on the scales the SVG was drawn with.
    const sc = chartScales(chart);
    const pos = (v, a, start, length, flip) => { const t = (x) => (a.log ? Math.log10(x) : x); const f = (t(v) - t(a.min)) / ((t(a.max) - t(a.min)) || 1); return flip ? start + length - f * length : start + f * length; };
    let best = null;
    for (const s of chart.series.filter((x) => x.visible !== false)) {
      for (let i = 0; i < Math.min(s.x.length, s.y.length); i++) {
        if (!Number.isFinite(s.x[i]) || !Number.isFinite(s.y[i])) continue;
        const dist = Math.hypot(pos(s.x[i], sc.x, bx, bw, false) - sx, pos(s.y[i], sc.y, by, bh, true) - sy);
        if (!best || dist < best.dist) best = { dist, s, x: s.x[i], y: s.y[i], label: s.labels?.[i] };
      }
    }
    this.status.textContent = best && best.dist < 24 ? `${best.s.name || ''} · x ${best.label ?? +best.x.toPrecision(6)} · y ${+best.y.toPrecision(6)}` : this.summary ?? '';
  }

  /** The context menu: the chart's own buttons, then where its data comes from. */
  contextEntries() {
    return ['plot.series', 'plot.fromSheet', '-', 'plot.labels', 'plot.axes', 'plot.grid', 'plot.legend', '-', 'plot.save', 'plot.print'];
  }

  destroy() {
    clearInterval(this.timer); clearTimeout(this.soon);
    this.off?.();
    this.root.remove();
    if (current === this) current = null;
  }
}
