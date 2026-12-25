// The charts of the trend screen, drawn as SVG without any library: stacked columns, columns side by
// side, and a line. One scale for each chart; every colour is a variable of the style sheet, so that the
// light, the dark and the printed page have their own. A chart follows the width of its place, tells the
// numbers under the mouse, and with the arrow keys, and every number is in the table beside it as well.
import { escapeHtml as e } from '../ui/dom.js';
import { count } from '../format.js';

const LEFT = 44; const RIGHT = 14; const TOP = 14; const BOTTOM = 24;
/** Round steps for a scale from 0: [0, …, top]. */
export function ticksOf(top, most = 4) {
  if (top <= 0) return [0, 1];
  const raw = top / most;
  const ten = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= raw - 1e-9));
  return Array.from({ length: Math.ceil(top / step - 1e-9) + 1 }, (_, i) => i * step);
}
/** A column standing on its foot, its upper corners rounded when it is the topmost. */
const bar = (x, y, w, h, round, fill, more = '') => {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `<path d="M${x.toFixed(1)} ${(y + h).toFixed(1)}V${(y + r).toFixed(1)}q0 ${-r} ${r} ${-r}h${(w - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}V${(y + h).toFixed(1)}z" fill="${fill}"${more}/>`;
};

/**
 * spec: { kind: 'stack' | 'side' | 'line', points: [{ label, full, values: { key: number }, more: [[name, text]] }],
 *   series: [{ key, name, color }], goal: { value, name }, top (the end of the scale), name (what it shows), height }
 */
export function chartSvg(spec, width) {
  const { kind, points, series, goal, name } = spec;
  const height = spec.height ?? 210;
  const [w, h] = [Math.max(120, width) - LEFT - RIGHT, height - TOP - BOTTOM];
  const sum = (p) => series.reduce((n, s) => n + (p.values[s.key] ?? 0), 0);
  const high = Math.max(goal?.value ?? 0, ...points.map((p) => (kind === 'stack' ? sum(p) : Math.max(...series.map((s) => p.values[s.key] ?? 0)))), 1);
  const ticks = spec.top ? [0, 1, 2, 3, 4].map((i) => (spec.top * i) / 4) : ticksOf(high);
  const y = (v) => TOP + h - (v / ticks.at(-1)) * h;
  const slot = w / Math.max(1, points.length);
  const mid = (i) => LEFT + slot * (i + 0.5);
  const grid = ticks.map((t) => `<path class="c-grid ${t ? '' : 'c-base'}" d="M${LEFT} ${y(t).toFixed(1)}h${w.toFixed(1)}"/><text class="c-tick" x="${LEFT - 7}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${e(count(t))}</text>`).join('');
  // As many labels as fit, the last always among them.
  const wide = Math.max(...points.map((p) => p.label.length * 6.4 + 14), 30);
  const every = Math.max(1, Math.ceil(wide / slot));
  const labels = points.map((p, i) => ((points.length - 1 - i) % every ? '' : `<text class="c-tick" x="${Math.min(LEFT + w - 2, Math.max(LEFT, mid(i))).toFixed(1)}" y="${height - 7}" text-anchor="${i === points.length - 1 && slot < wide ? 'end' : 'middle'}">${e(p.label)}</text>`)).join('');
  let marks = '';
  if (kind === 'line') {
    const [s] = series;
    const at = points.map((p, i) => [mid(i), y(p.values[s.key] ?? 0)]);
    marks = `<path class="c-line" d="${at.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('')}" stroke="${s.color}"/>`;
    if (slot >= 14) marks += at.map(([a, b]) => `<circle class="c-dot" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="4" fill="${s.color}"/>`).join('');
    else if (at.length) marks += `<circle class="c-dot" cx="${at.at(-1)[0].toFixed(1)}" cy="${at.at(-1)[1].toFixed(1)}" r="4" fill="${s.color}"/>`;
  } else if (kind === 'side') {
    const each = Math.max(1, Math.min(24, (slot * 0.72 - 2 * (series.length - 1)) / series.length));
    const all = each * series.length + 2 * (series.length - 1);
    marks = points.map((p, i) => series.map((s, k) => { const v = p.values[s.key] ?? 0; return v ? bar(mid(i) - all / 2 + k * (each + 2), y(v), each, Math.max(1.5, TOP + h - y(v)), true, s.color) : ''; }).join('')).join('');
  } else {
    const each = Math.max(1, Math.min(24, slot > 5 ? slot * 0.7 : slot - 0.5));
    marks = points.map((p, i) => {
      let foot = TOP + h;
      const shown = series.filter((s) => p.values[s.key] > 0);
      return shown.map((s, k) => {
        const tall = (p.values[s.key] / ticks.at(-1)) * h;
        // Two pixels of the ground between the parts, where a part is tall enough to spare them.
        const gap = k && tall > 4 ? 2 : 0;
        const out = bar(mid(i) - each / 2, foot - tall, each, Math.max(1, tall - gap), k === shown.length - 1, s.color);
        foot -= tall;
        return out;
      }).join('');
    }).join('');
  }
  const last = points.at(-1);
  const end = last && kind !== 'side' ? (kind === 'stack' ? sum(last) : last.values[series[0].key] ?? 0) : null;
  const said = end === null || !points.length ? '' : `<text class="c-value" x="${Math.min(LEFT + w, mid(points.length - 1)).toFixed(1)}" y="${Math.max(10, y(end) - 7).toFixed(1)}" text-anchor="${slot < 26 ? 'end' : 'middle'}">${e(count(end))}</text>`;
  const aim = goal ? `<path class="c-goal" d="M${LEFT} ${y(goal.value).toFixed(1)}h${w.toFixed(1)}"/>` : '';
  return `<svg class="c-svg" viewBox="0 0 ${Math.max(120, width)} ${height}" width="${Math.max(120, width)}" height="${height}" role="img" aria-label="${e(name)}">${grid}${labels}<g class="c-marks">${marks}</g>${aim}${said}<path class="c-here" d="M0 ${TOP}v${h}" hidden/></svg>`;
}
export const legendHtml = (spec) => (spec.series.length > 1 || spec.goal ? `<div class="c-legend">${spec.series.map((s) => `<span><i style="background:${s.color}"></i>${e(s.name)}</span>`).join('')}${spec.goal ? `<span><i class="c-dash"></i>${e(spec.goal.name)}</span>` : ''}</div>` : '');

let watcher = null;
/** Draws a chart into a place and keeps it as wide as that. onPick(i): a point was pressed. */
export function chart(host, spec, { onPick } = {}) {
  host.classList.add('chart');
  host.innerHTML = `<div class="c-plot" tabindex="0" role="group" aria-label="${e(spec.name)}"></div>${legendHtml(spec)}<div class="c-tip" role="status" hidden></div>`;
  const plot = host.querySelector('.c-plot'); const tip = host.querySelector('.c-tip');
  let width = 0; let at = -1;
  const draw = () => { const w = Math.floor(plot.clientWidth); if (!w || w === width) return; width = w; plot.innerHTML = chartSvg(spec, w); at = -1; tip.hidden = true; };
  const show = (i) => {
    at = i;
    const line = plot.querySelector('.c-here');
    if (i < 0) { tip.hidden = true; line?.setAttribute('hidden', ''); return; }
    const p = spec.points[i];
    const slot = (width - LEFT - RIGHT) / spec.points.length;
    const x = LEFT + slot * (i + 0.5);
    line.removeAttribute('hidden'); line.setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
    tip.innerHTML = `<b>${e(p.full ?? p.label)}</b>${spec.series.map((s) => `<span><i style="background:${s.color}"></i><span class="grow">${e(s.name)}</span><b>${e(count(p.values[s.key] ?? 0))}</b></span>`).join('')}${(p.more ?? []).map(([k, v]) => `<span class="c-more"><span class="grow">${e(k)}</span><b>${e(v)}</b></span>`).join('')}`;
    tip.hidden = false;
    const wide = tip.offsetWidth;
    tip.style.left = `${Math.max(0, x + 12 + wide > width ? x - 12 - wide : x + 12)}px`;
  };
  const pointAt = (event) => { const r = plot.getBoundingClientRect(); const i = Math.floor((event.clientX - r.left - LEFT) / ((width - LEFT - RIGHT) / spec.points.length)); return i >= 0 && i < spec.points.length ? i : -1; };
  plot.addEventListener('pointermove', (event) => { const i = pointAt(event); if (i !== at) show(i); });
  plot.addEventListener('pointerleave', () => show(-1));
  plot.addEventListener('blur', () => show(-1));
  plot.addEventListener('click', (event) => { const i = pointAt(event); if (i >= 0) onPick?.(i); });
  plot.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -1e6, End: 1e6 }[event.key];
    if (step) { event.preventDefault(); event.stopPropagation(); show(Math.max(0, Math.min(spec.points.length - 1, (at < 0 && step < 0 ? spec.points.length : at) + step))); }
    if (event.key === 'Enter' && at >= 0) { event.preventDefault(); onPick?.(at); }
    if (event.key === 'Escape' && at >= 0) { event.stopPropagation(); show(-1); }
  });
  watcher ??= new ResizeObserver((list) => requestAnimationFrame(() => { for (const x of list) if (x.target.isConnected) x.target.redraw?.(); }));
  plot.redraw = draw;
  watcher.observe(plot);
  draw();
}
