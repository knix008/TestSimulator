// Sparklines: the small line, column and win/loss charts inside cells. Drawing, and the settings of a group in
// the analysis panel. `group` is the group of the sheet (crates/sheetcore/API.md, "sparklines").
import { t } from '../i18n.js';
import { row, num, text, select, color, toggle } from '../office/panel.js';

/** The points of one sparkline: the core sends plain numbers, or { v, x } when it has a date axis. */
function points(group, values) {
  const list = Array.isArray(values) ? values : values?.v ?? [];
  const at = Array.isArray(values) ? null : values?.x;
  const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  let pts = list.map((v, i) => ({ v: number(v) ?? (group.empty === 'zero' ? 0 : null), x: at ? number(at[i]) : i }));
  if (at) pts = pts.filter((p) => p.x !== null).sort((a, b) => a.x - b.x);
  return pts;
}

/** The lowest and highest value of every sparkline of the group (axes that are the same for all). */
export function groupLimits(group, all) {
  if (group.minType !== 'group' && group.maxType !== 'group') return null;
  const nums = (all ?? []).flatMap((values) => points(group, values).map((p) => p.v)).filter((v) => v !== null);
  return nums.length ? [Math.min(...nums), Math.max(...nums)] : null;
}

/** Draws one sparkline in a box. `limits`: what groupLimits said. */
export function drawSparkline(ctx, group, values, x, y, w, h, limits = null) {
  const pts = points(group, values);
  const present = pts.filter((p) => p.v !== null).map((p) => p.v);
  if (!present.length) return;
  const kind = group.type ?? 'line';
  const line = group.color || '#376092';
  const neg = group.negativeColor || '#d00000';
  const mark = group.markerColor || neg;
  const n = pts.length;
  ctx.save();
  ctx.beginPath(); ctx.rect(x - 1, y - 1, w + 2, h + 2); ctx.clip();

  // Where each point stands across: by its order, or by its date.
  const x0 = pts[0].x; const span = pts[n - 1].x - x0;
  let gap = span / Math.max(1, n - 1);
  if (!Array.isArray(values)) for (let i = 1; i < n; i += 1) { const d = pts[i].x - pts[i - 1].x; if (d > 0) gap = Math.min(gap, d); }
  const slots = span > 0 ? span / gap + 1 : 1;
  const flip = (px, width = 0) => (group.rtl ? 2 * x + w - px - width : px);
  const slot = w / slots;
  const bw = Math.max(1, slot - 1);
  const bar = (p) => flip(x + (span > 0 ? (p.x - x0) / gap : 0) * slot, bw);
  const axis = (py) => { ctx.strokeStyle = group.axisColor || '#000000'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, Math.round(py) + 0.5); ctx.lineTo(x + w, Math.round(py) + 0.5); ctx.stroke(); };

  const hi = Math.max(...present); const lo = Math.min(...present);
  const iMax = pts.findIndex((p) => p.v === hi); const iMin = pts.findIndex((p) => p.v === lo);
  const firstI = pts.findIndex((p) => p.v !== null); const lastI = n - 1 - [...pts].reverse().findIndex((p) => p.v !== null);
  /** The colour of a point that is marked (nothing: it is not). */
  const marked = (i, v) => {
    if (group.high && i === iMax) return group.highColor || mark;
    if (group.low && i === iMin) return group.lowColor || mark;
    if (group.first && i === firstI) return group.firstColor || mark;
    if (group.last && i === lastI) return group.lastColor || mark;
    if (group.negative && v < 0) return neg;
    return null;
  };

  if (kind === 'winLoss') {
    pts.forEach((p, i) => {
      if (p.v === null || p.v === 0) return;
      ctx.fillStyle = marked(i, p.v) ?? line;
      ctx.fillRect(bar(p), p.v > 0 ? y : y + h / 2, bw, h / 2 - 1);
    });
    if (group.axis) axis(y + h / 2);
    ctx.restore();
    return;
  }
  const end = (type, own, all, fixed) => (type === 'custom' && Number.isFinite(fixed) ? fixed : type === 'group' && all !== undefined ? all : own);
  let min = end(group.minType, lo, limits?.[0], group.min);
  let max = end(group.maxType, hi, limits?.[1], group.max);
  if (kind === 'column' && group.minType !== 'custom') min = Math.min(0, min);
  if (kind === 'column' && group.maxType !== 'custom') max = Math.max(0, max);
  if (max <= min) { max = min + 1; min -= 1; }
  const Y = (v) => y + h - ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * h;
  if (kind === 'column') {
    const base = Y(0);
    pts.forEach((p, i) => {
      if (p.v === null) return;
      ctx.fillStyle = marked(i, p.v) ?? line;
      const py = Y(p.v);
      ctx.fillRect(bar(p), Math.min(base, py), bw, Math.max(1, Math.abs(py - base)));
    });
  } else {
    const X = (p) => flip(span > 0 ? x + ((p.x - x0) / span) * w : x + w / 2);
    ctx.strokeStyle = line; ctx.lineWidth = (group.weight ?? 0.75) * (5 / 3);
    ctx.beginPath();
    let pen = false;
    for (const p of pts) {
      if (p.v === null) { if (group.empty !== 'span') pen = false; } else if (pen) ctx.lineTo(X(p), Y(p.v)); else { ctx.moveTo(X(p), Y(p.v)); pen = true; }
    }
    ctx.stroke();
    pts.forEach((p, i) => {
      if (p.v === null) return;
      const c = marked(i, p.v) ?? (group.markers ? mark : null);
      if (!c) return;
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.arc(X(p), Y(p.v), 2, 0, Math.PI * 2); ctx.fill();
    });
  }
  if (group.axis && min <= 0 && max >= 0) axis(Math.min(Y(0), y + h - 1));
  ctx.restore();
}

// ───────────────────────── the settings in the panel

const POINTS = ['high', 'low', 'first', 'last'];

export function sparkRows(g) {
  const axisRow = (side) => {
    const type = g[`${side}Type`] ?? 'individual';
    return [
      row('shAxis', t(`sheet.spark.${side}Axis`), select(`sq:${side}Type`, type, ['individual', 'group', 'custom'].map((k) => [k, t(`sheet.spark.axis.${k}`)]), 'shAxis')),
      type === 'custom' ? row('shNumber', t(`sheet.spark.${side}Value`), num(`sq:${side}`, g[side] ?? 0, -1e12, 1e12, 'any')) : '',
    ];
  };
  const has = (k) => g[k];
  return [
    g.type === 'line' || !g.type ? row('lineWidth', t('sheet.spark.weight'), num('sq:weight', g.weight ?? 0.75, 0.25, 6, 0.25)) : '',
    g.markers || POINTS.some(has) ? row('fillColor', t('sheet.spark.markerColor'), color('sq:markerColor', g.markerColor, '#d00000', false)) : '',
    ...POINTS.filter(has).map((k) => row('fillColor', t(`sheet.spark.${k}Color`), color(`sq:${k}Color`, g[`${k}Color`] ?? g.markerColor, '#d00000', false))),
    row('shAxis', t('sheet.spark.axisShown'), toggle('sq:axis', g.axis)),
    g.axis ? row('lineColor', t('sheet.spark.axisColor'), color('sq:axisColor', g.axisColor, '#000000', false)) : '',
    ...(g.type === 'winLoss' ? [] : [...axisRow('min'), ...axisRow('max')]),
    row('calendar', t('sheet.spark.dates'), text('sq:dateAxis', g.dateAxis ?? '')),
    row('shSkipBlanks', t('sheet.spark.empty'), select('sq:empty', g.empty ?? 'gap', ['gap', 'zero', 'span'].map((k) => [k, t(`sheet.spark.empty.${k}`)]), 'shSkipBlanks')),
    row('eye', t('sheet.spark.hiddenData'), toggle('sq:hiddenData', g.hiddenData)),
    row('shRtl', t('sheet.spark.rtl'), toggle('sq:rtl', g.rtl)),
  ];
}

/** What a change in the panel means for the group (`key` without its "sq:"). */
export function sparkPatch(key, el) {
  if (el.type === 'checkbox') return { [key]: el.checked || undefined };
  if (['weight', 'min', 'max'].includes(key)) return { [key]: Number(el.value) };
  if (key === 'dateAxis') return { dateAxis: el.value.trim().replace(/\$/g, '') || undefined };
  return { [key]: el.value };
}
