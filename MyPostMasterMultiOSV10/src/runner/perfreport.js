// Performance test reports, after JMeter's: a self-contained HTML dashboard (test settings, verdict, headline numbers,
// Apdex, pass criteria, the change from the last run, response times over time, transactions per second, active
// users, histogram as inline SVG, timing phases, Summary Report, Aggregate Report, response codes, errors) and CSV
// (the Aggregate Report per request + TOTAL, then one row per second).
// Pure functions: `t` (the i18n function) comes from the caller, so tests and the app share them.
import { PERF_PHASES } from './runner.js';
import { locale } from '../i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (v) => `${Math.round(v ?? 0)} ms`;
const pct = (v) => `${((v ?? 0) * 100).toFixed(2)}%`;
const fix = (v, n = 2) => (v ?? 0).toFixed(n);
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

const totalRow = (s) => ({ name: 'TOTAL', method: '', count: s.total, errors: s.errors, errorRate: s.errorRate, throughput: s.throughput, receivedKBps: s.receivedKBps, sentKBps: s.sentKBps, avgBytes: s.avgBytes, min: s.min, avg: s.avg, p50: s.p50, p90: s.p90, p95: s.p95, p99: s.p99, max: s.max, stdDev: s.stdDev });

/** run = { name, at, lang, config, stats, checks, compare } */
export function perfReportCsv(run) {
  const s = run.stats ?? {};
  const head = ['label', 'method', 'samples', 'errors', 'error_rate', 'throughput_per_s', 'received_kb_per_s', 'sent_kb_per_s', 'avg_bytes', 'min_ms', 'avg_ms', 'median_ms', 'p90_ms', 'p95_ms', 'p99_ms', 'max_ms', 'std_dev_ms'];
  const row = (r) => [r.name, r.method, r.count ?? 0, r.errors ?? 0, fix(r.errorRate, 4), fix(r.throughput), fix(r.receivedKBps), fix(r.sentKBps), fix(r.avgBytes, 1), ...['min', 'avg', 'p50', 'p90', 'p95', 'p99', 'max'].map((k) => Math.round(r[k] ?? 0)), fix(r.stdDev)].map(csvCell).join(',');
  const lines = [head.join(','), ...(s.requests ?? []).map(row), row(totalRow(s)), ''];
  lines.push(['second', 'active_users', 'samples', 'errors', 'kb', 'avg_ms', 'median_ms', 'p90_ms', 'p95_ms', 'p99_ms', 'max_ms'].join(','));
  for (const x of s.seconds ?? []) lines.push([x.t, x.users, x.requests, x.errors, fix((x.bytes ?? 0) / 1024), ...['avg', 'p50', 'p90', 'p95', 'p99', 'max'].map((k) => Math.round(x[k] ?? 0))].join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** An SVG line chart over the seconds: series [{ key | value(x), color, label }]. */
function lineSvg(seconds, series, unit) {
  const w = 760;
  const h = 210;
  const pad = 48;
  if (!seconds?.length) return '';
  const val = (s, x) => (s.value ? s.value(x) : x[s.key] ?? 0);
  const max = Math.max(1, ...seconds.flatMap((x) => series.map((s) => val(s, x))));
  const X = (i) => pad + ((w - pad - 10) * i) / Math.max(1, seconds.length - 1);
  const Y = (v) => 10 + (h - 44) * (1 - v / max);
  return `<svg viewBox="0 0 ${w} ${h}" width="100%">
    ${[0, 1, 2, 3, 4].map((i) => `<line x1="${pad}" x2="${w - 10}" y1="${10 + ((h - 44) * i) / 4}" y2="${10 + ((h - 44) * i) / 4}" stroke="#e3e3e3"/>`).join('')}
    ${series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${seconds.map((x, i) => `${X(i).toFixed(1)},${Y(val(s, x)).toFixed(1)}`).join(' ')}"/>`).join('')}
    <text x="2" y="16" font-size="11" fill="#666">${esc(`${Number.isInteger(max) ? max : max.toFixed(1)} ${unit}`)}</text><text x="${pad - 12}" y="${h - 30}" font-size="11" fill="#666">0</text><text x="${w - 50}" y="${h - 22}" font-size="11" fill="#666">${seconds.length - 1} s</text>
    <g font-size="12">${series.map((s, i) => `<rect x="${pad + i * 110}" y="${h - 14}" width="10" height="10" fill="${s.color}"/><text x="${pad + i * 110 + 14}" y="${h - 5}">${esc(s.label)}</text>`).join('')}</g></svg>`;
}

function histogramSvg(bars) {
  const w = 760;
  const h = 200;
  if (!bars?.length) return '';
  const max = Math.max(1, ...bars.map((b) => b.count));
  const bw = (w - 58) / bars.length;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%"><g font-size="10" fill="#666">${bars.map((b, i) => {
    const bh = ((h - 40) * b.count) / max;
    return `<rect x="${(48 + i * bw + 2).toFixed(1)}" y="${(h - 24 - bh).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${bh.toFixed(1)}" fill="#0090ff"/><text x="${(48 + i * bw + 2).toFixed(1)}" y="${h - 10}">${esc(b.to == null ? `≥${b.from}` : `${b.from}–${b.to}`)}</text>${b.count ? `<text x="${(48 + i * bw + 4).toFixed(1)}" y="${(h - 28 - bh).toFixed(1)}">${b.count}</text>` : ''}`;
  }).join('')}</g><text x="2" y="14" font-size="11" fill="#666">${max}</text></svg>`;
}

const table = (head, rows, cls = '') => `<table class="${cls}"><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>${rows.map((r, i) => `<tr class="${i === rows.length - 1 && cls.includes('with-total') ? 'total' : ''}">${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;

export function perfReportHtml(run, t) {
  const s = run.stats ?? {};
  const c = run.config ?? {};
  const checks = run.checks ?? [];
  const verdict = checks.length ? (checks.every((x) => x.passed) ? 'pass' : 'fail') : null;
  const card = (label, value, cls = '') => `<div class="card ${cls}"><b>${esc(value)}</b><span>${esc(label)}</span></div>`;
  const phases = PERF_PHASES.filter((p) => (s.phases?.[p] ?? 0) > 0);
  const phaseTotal = phases.reduce((a, p) => a + s.phases[p], 0) || 1;
  const colors = { dns: '#8e4ec6', tcp: '#0090ff', tls: '#12a594', request: '#ffb224', firstByte: '#f76b15', download: '#30a46c' };
  const rows = [...(s.requests ?? []), totalRow(s)];
  const settings = [
    [t('perf.users'), c.users], [t('perf.rampUp'), `${c.rampUpSec ?? 0} s`], [t('perf.loops'), c.loops ? c.loops : t('perf.untilDuration')], [t('perf.duration'), `${c.durationSec} s`],
    [t('perf.profile'), t(`perf.profile.${c.profile ?? 'fixed'}`)], [t('perf.timerMode'), c.timer ? `${t(`perf.timer.${c.timer.mode}`)} ${c.timer.ms} ms${c.timer.range ? ` ± ${c.timer.range} ms` : ''}` : t('perf.timer.none')],
    [t('perf.throughputTarget'), c.throughputPerMin ? `${c.throughputPerMin} ${t('perf.perMinute')}` : '—'], [t('runner.data'), c.dataName ?? '—'],
    [t('perf.assertStatus'), c.assertions?.status || '—'], [t('perf.assertMaxMs'), c.assertions?.maxMs ? `${c.assertions.maxMs} ms` : '—'], [t('perf.assertMaxBytes'), c.assertions?.maxBytes ? `${c.assertions.maxBytes} B` : '—'], ['Apdex T / F', `${c.apdexT ?? 500} / ${c.apdexF ?? 1500} ms`],
  ];
  const metricName = (k) => ({ errorRate: t('perf.errorRate'), throughput: t('perf.throughput'), avg: t('runner.avg'), max: t('perf.max'), stdDev: t('perf.col.stdDev'), apdex: 'Apdex' }[k] ?? k.toUpperCase());
  const fmt = (k, v) => (k === 'errorRate' ? pct(v) : k === 'throughput' ? fix(v) : k === 'apdex' ? fix(v, 3) : ms(v));
  return `<!doctype html><html lang="${esc(run.lang ?? 'en')}"><head><meta charset="utf-8"><title>${esc(`${t('perf.report')} — ${run.name}`)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#1c2024;max-width:1200px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px;border-bottom:1px solid #e3e3e3;padding-bottom:4px}.muted{color:#666}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}.card{border:1px solid #ddd;border-radius:8px;padding:8px 12px}.card b{display:block;font-size:18px}.card span{color:#666;font-size:12px}
.card.bad b,.bad{color:#d13438}.ok{color:#18794e}table{border-collapse:collapse;width:100%;margin:4px 0}th,td{border:1px solid #ddd;padding:4px 8px;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#f6f6f6}tr.total td{font-weight:700;background:#fafafa}
.verdict{display:inline-block;padding:4px 12px;border-radius:12px;font-weight:700;color:#fff}.verdict.pass{background:#18794e}.verdict.fail{background:#d13438}
.bar{display:flex;height:18px;border-radius:4px;overflow:hidden}.bar i{display:block}.settings td,.settings th{text-align:left}</style></head><body>
<h1>${esc(t('perf.report'))} — ${esc(run.name)}</h1>
<p class="muted">${esc(new Date(run.at ?? Date.now()).toLocaleString(locale()))} · ${esc(t('perf.elapsed'))} ${esc(fix(s.elapsed, 1))} s</p>
${verdict ? `<p><span class="verdict ${verdict}">${esc(t(`perf.verdict.${verdict}`))}</span></p>` : ''}
<h2>${esc(t('perf.settings'))}</h2>${table([t('perf.metric'), t('perf.value')], settings, 'settings')}
<h2>${esc(t('perf.view.summary'))}</h2>
<div class="cards">${card(t('perf.col.samples'), s.total ?? 0)}${card(t('perf.okSamples'), s.ok ?? 0)}${card(t('runner.errors'), s.errors ?? 0, s.errors ? 'bad' : '')}${card(t('perf.successRate'), pct(s.successRate))}${card(t('perf.errorRate'), pct(s.errorRate), s.errorRate > 0 ? 'bad' : '')}${card(t('perf.timeouts'), s.timeouts ?? 0, s.timeouts ? 'bad' : '')}${card(t('perf.assertionFailures'), s.assertionFailures ?? 0, s.assertionFailures ? 'bad' : '')}
${card(t('perf.throughput'), fix(s.throughput))}${card(t('perf.peakThroughput'), s.peakThroughput ?? 0)}${card(t('perf.peakUsers'), s.peakUsers ?? 0)}${card(t('runner.avg'), ms(s.avg))}${card(t('perf.min'), ms(s.min))}${card(t('perf.max'), ms(s.max))}${card(t('perf.col.stdDev'), fix(s.stdDev, 1))}
${card(t('perf.col.median'), ms(s.p50))}${card('P75', ms(s.p75))}${card('P90', ms(s.p90))}${card('P95', ms(s.p95))}${card('P99', ms(s.p99))}${card(t('perf.latency'), ms(s.latency?.avg))}${card(t('perf.connectTime'), ms(s.connect?.avg))}
${card(`Apdex (T ${s.apdexT ?? 500} / F ${s.apdexF ?? 1500})`, fix(s.apdex, 3), s.apdex < 0.7 ? 'bad' : '')}${card(t('perf.received'), `${fix((s.bytesIn ?? 0) / 1024, 1)} KB`)}${card(t('perf.sent'), `${fix((s.bytesOut ?? 0) / 1024, 1)} KB`)}${card(t('perf.col.recvKB'), fix(s.receivedKBps))}${card(t('perf.col.avgBytes'), fix(s.avgBytes, 0))}</div>
${checks.length ? `<h2>${esc(t('perf.criteria'))}</h2>${table([t('perf.metric'), t('perf.limit'), t('perf.measured'), t('perf.result')], checks.map((x) => [t(`perf.th.${x.key}`), `${x.op} ${x.limit} ${x.unit}`, `${x.value.toFixed(x.unit === 'ms' ? 0 : x.unit ? 2 : 3)} ${x.unit}`, t(x.passed ? 'perf.verdict.pass' : 'perf.verdict.fail')]))}` : ''}
${run.compare && Object.keys(run.compare).length ? `<h2>${esc(t('perf.compare'))}</h2>${table([t('perf.metric'), t('perf.before'), t('perf.after'), t('perf.change')], Object.entries(run.compare).map(([k, v]) => [metricName(k), fmt(k, v.before), fmt(k, v.after), `${v.delta >= 0 ? '+' : ''}${fmt(k, v.delta)}`]))}` : ''}
<h2>${esc(t('perf.chart.time'))}</h2>${lineSvg(s.seconds, [{ key: 'avg', color: '#0090ff', label: t('runner.avg') }, { key: 'p90', color: '#12a594', label: 'P90' }, { key: 'p95', color: '#f76b15', label: 'P95' }, { key: 'p99', color: '#e5484d', label: 'P99' }], 'ms')}
<h2>${esc(t('perf.chart.tps'))}</h2>${lineSvg(s.seconds, [{ key: 'requests', color: '#30a46c', label: t('perf.rps') }, { key: 'errors', color: '#e5484d', label: t('runner.errors') }], '/s')}
<h2>${esc(t('perf.chart.threads'))}</h2>${lineSvg(s.seconds, [{ key: 'users', color: '#8e4ec6', label: t('perf.activeUsers') }], '')}
<h2>${esc(t('perf.chart.histogram'))}</h2>${histogramSvg(s.histogram)}
${phases.length ? `<h2>${esc(t('perf.phases'))}</h2><div class="bar">${phases.map((p) => `<i style="width:${(s.phases[p] / phaseTotal) * 100}%;background:${colors[p]}" title="${esc(t(`perf.phase.${p}`))}"></i>`).join('')}</div>
${table(phases.map((p) => t(`perf.phase.${p}`)), [phases.map((p) => `${s.phases[p].toFixed(1)} ms`)])}` : ''}
<h2>${esc(t('perf.view.report'))}</h2>${table([t('perf.col.label'), t('perf.col.samples'), t('runner.avg'), t('perf.min'), t('perf.max'), t('perf.col.stdDev'), t('perf.col.error'), t('perf.throughput'), t('perf.col.recvKB'), t('perf.col.sentKB'), t('perf.col.avgBytes')], rows.map((r) => [r.name, r.count, ms(r.avg), ms(r.min), ms(r.max), fix(r.stdDev), pct(r.errorRate), fix(r.throughput), fix(r.receivedKBps), fix(r.sentKBps), fix(r.avgBytes, 1)]), 'with-total')}
<h2>${esc(t('perf.view.aggregate'))}</h2>${table([t('perf.col.label'), t('perf.col.samples'), t('runner.avg'), t('perf.col.median'), t('perf.col.line', { p: 90 }), t('perf.col.line', { p: 95 }), t('perf.col.line', { p: 99 }), t('perf.min'), t('perf.max'), t('perf.col.error'), t('perf.throughput')], rows.map((r) => [r.name, r.count, ms(r.avg), ms(r.p50), ms(r.p90), ms(r.p95), ms(r.p99), ms(r.min), ms(r.max), pct(r.errorRate), fix(r.throughput)]), 'with-total')}
<h2>${esc(t('perf.statuses'))}</h2>${table([t('perf.status'), t('perf.col.samples'), '%'], Object.entries(s.statuses ?? {}).map(([k, n]) => [k === 'error' ? t('perf.sendError') : k, n, `${((n / Math.max(1, s.total)) * 100).toFixed(1)}%`]))}
${s.errorsTop?.length ? `<h2>${esc(t('perf.errors'))}</h2>${table([t('perf.message'), t('perf.col.samples'), '%'], s.errorsTop.map((x) => [x.message, x.count, `${((x.count / Math.max(1, s.errors)) * 100).toFixed(1)}%`]))}` : ''}
<p class="muted">MyPostMaster</p></body></html>`;
}
