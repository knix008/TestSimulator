// The performance test's parts of the runner tab, modelled on JMeter:
//   settings — Thread Group (users, ramp-up, loops or duration, load profile), Timer (constant / uniform random /
//              Gaussian random think time, constant throughput), CSV Data Set (delimiter, variable names, first line,
//              sharing, end of file), Assertions (response code, duration, size), Apdex (T, F), pass criteria;
//   results  — listeners as tabs: Summary (verdict, headline numbers, criteria, the change from the last run, timing
//              phases), Summary Report and Aggregate Report (JMeter's columns), Graphs (response times over time,
//              active threads, transactions per second, response codes per second, bytes per second, histogram),
//              View Results Tree (the sample log) and Errors (response codes, failure messages).
import { icon } from '../icons.js';
import { t, formatBytes, locale } from '../i18n.js';
import { PERF_PHASES, PERF_THRESHOLDS } from '../runner/runner.js';
import { statusClass } from './response.js';

export const PERF_VIEWS = ['summary', 'report', 'aggregate', 'graphs', 'tree', 'errors'];
export const PERF_CHARTS = ['time', 'threads', 'tps', 'codes', 'bytes', 'histogram'];
const CODE_COLORS = { 2: '#30a46c', 3: '#0090ff', 4: '#f76b15', 5: '#e5484d' };

/** The defaults of the settings (kept in the runner tab's config). */
export function perfDefaults(cfg) {
  cfg.users ??= 10;
  cfg.durationSec ??= 30;
  cfg.profile ??= 'fixed';
  cfg.rampUpSec ??= 0;
  cfg.loops ??= 0;
  cfg.timerMode ??= 'none';
  cfg.timerMs ??= 300;
  cfg.timerRange ??= 100;
  cfg.throughputPerMin ??= 0;
  cfg.dataDelimiter ??= 'auto';
  cfg.dataVariables ??= '';
  cfg.dataIgnoreFirst ??= false;
  cfg.dataSharing ??= 'all';
  cfg.dataEof ??= 'recycle';
  cfg.assertStatus ??= '';
  cfg.assertMaxMs ??= 0;
  cfg.assertMaxBytes ??= 0;
  cfg.apdexT ??= 500;
  cfg.apdexF ??= 1500;
  cfg.thresholds ??= {};
  cfg.perfView ??= 'summary';
  return cfg;
}

/** The runPerformance options from the settings. */
export function perfOptions(cfg) {
  return {
    users: Number(cfg.users) || 1, durationSec: Number(cfg.durationSec) || 30, profile: cfg.profile, rampUpSec: Number(cfg.rampUpSec) || 0, loops: Number(cfg.loops) || 0,
    timer: cfg.timerMode === 'none' ? null : { mode: cfg.timerMode, ms: Number(cfg.timerMs) || 0, range: Number(cfg.timerRange) || 0 },
    throughputPerMin: Number(cfg.throughputPerMin) || 0,
    data: cfg.data, dataSharing: cfg.dataSharing, dataRecycle: cfg.dataEof !== 'stop',
    assertions: { status: String(cfg.assertStatus ?? '').trim(), maxMs: Number(cfg.assertMaxMs) || 0, maxBytes: Number(cfg.assertMaxBytes) || 0 },
    apdexT: Number(cfg.apdexT) || 500, apdexF: Number(cfg.apdexF) || 1500,
    skipScripts: cfg.skipScripts !== false,
  };
}

const sel = (h, key, value, options) => `<select data-run-set="${key}">${options.map(([v, label]) => `<option value="${h(v)}" ${String(value) === String(v) ? 'selected' : ''}>${h(label)}</option>`).join('')}</select>`;

/** The settings (below the target, environment and data file rows the runner draws). */
export function perfConfigHtml(cfg, h) {
  const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${h(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${h(label)}</span></span><span class="row-control">${control}</span></div>`;
  const num = (key, min, max, unit = '', step = '1') => `<input type="number" class="num" data-run-set="${key}" value="${h(cfg[key])}" min="${min}" max="${max}" step="${step}" />${unit ? `<small class="muted">${h(unit)}</small>` : ''}`;
  const text = (key, placeholder) => `<input type="text" data-run-set="${key}" value="${h(cfg[key] ?? '')}" placeholder="${h(placeholder)}" />`;
  const head = (glyph, key) => `<h4 class="perf-section">${icon(glyph)}<span>${h(t(`perf.sec.${key}`))}</span><small class="muted">${h(t(`perf.sec.${key}Hint`))}</small></h4>`;
  const thresholds = PERF_THRESHOLDS.map((d) => row(d.metric === 'throughput' ? 'speed' : d.metric === 'errorRate' ? 'error' : d.metric === 'apdex' ? 'check' : 'timer', t(`perf.th.${d.key}`),
    `<small class="muted mono">${h(d.op)}</small><input type="number" class="num" min="0" step="any" data-run-th="${d.key}" value="${h(cfg.thresholds[d.key] ?? '')}" placeholder="${h(t('perf.noLimit'))}" />${d.unit ? `<small class="muted">${h(d.unit)}</small>` : ''}`)).join('');
  return `<div class="perf-config">
    ${head('users', 'threads')}
    ${row('run-users', t('perf.users'), num('users', 1, 1000))}
    ${row('trendUp', t('perf.rampUp'), num('rampUpSec', 0, 3600, 's'), t('perf.rampUpTip'))}
    ${row('repeat', t('perf.loops'), num('loops', 0, 1000000), t('perf.loopsTip'))}
    ${row('run-durationSec', t('perf.duration'), num('durationSec', 1, 86400, 's'))}
    ${row('chart', t('perf.profile'), sel(h, 'profile', cfg.profile, ['fixed', 'ramp', 'spike', 'peak'].map((x) => [x, t(`perf.profile.${x}`)])))}
    ${head('timer', 'timer')}
    ${row('timer', t('perf.timerMode'), sel(h, 'timerMode', cfg.timerMode, ['none', 'constant', 'uniform', 'gaussian'].map((x) => [x, t(`perf.timer.${x}`)])))}
    ${cfg.timerMode !== 'none' ? row('run-thinkMs', t(cfg.timerMode === 'constant' ? 'perf.timerDelay' : 'perf.timerOffset'), num('timerMs', 0, 600000, 'ms')) : ''}
    ${['uniform', 'gaussian'].includes(cfg.timerMode) ? row('sliders', t(cfg.timerMode === 'uniform' ? 'perf.timerRange' : 'perf.timerDeviation'), num('timerRange', 0, 600000, 'ms')) : ''}
    ${row('speed', t('perf.throughputTarget'), num('throughputPerMin', 0, 6000000, t('perf.perMinute')), t('perf.throughputTargetTip'))}
    ${head('csvFile', 'data')}
    ${row('csvFile', t('perf.delimiter'), sel(h, 'dataDelimiter', cfg.dataDelimiter, [['auto', t('perf.delimiter.auto')], [',', ', (comma)'], [';', '; (semicolon)'], ['\\t', 'Tab'], ['|', '| (pipe)']]))}
    ${row('variable', t('perf.variableNames'), text('dataVariables', t('perf.variableNamesHint')))}
    ${row('skip', t('perf.ignoreFirst'), `<input type="checkbox" data-run-set="dataIgnoreFirst" ${cfg.dataIgnoreFirst ? 'checked' : ''} ${cfg.dataVariables ? '' : 'disabled'} />`)}
    ${row('users', t('perf.sharing'), sel(h, 'dataSharing', cfg.dataSharing, [['all', t('perf.sharing.all')], ['user', t('perf.sharing.user')]]))}
    ${row('repeat', t('perf.eof'), sel(h, 'dataEof', cfg.dataEof, [['recycle', t('perf.eof.recycle')], ['stop', t('perf.eof.stop')]]))}
    ${head('check', 'assert')}
    ${row('status', t('perf.assertStatus'), text('assertStatus', '2xx · 200,201 · 2xx,304'))}
    ${row('timer', t('perf.assertMaxMs'), num('assertMaxMs', 0, 600000, 'ms'), t('perf.zeroOff'))}
    ${row('size', t('perf.assertMaxBytes'), num('assertMaxBytes', 0, 1e12, 'B'), t('perf.zeroOff'))}
    ${row('check', 'Apdex T', num('apdexT', 1, 600000, 'ms'), t('perf.apdexTip'))}
    ${row('check', 'Apdex F', num('apdexF', 1, 600000, 'ms'), t('perf.apdexTip'))}
    <label class="tw-check"><input type="checkbox" data-run-set="skipScripts" ${cfg.skipScripts !== false ? 'checked' : ''} /><span>${h(t('perf.skipScripts'))}</span></label>
    ${head('flag', 'criteria')}
    ${thresholds}
  </div>`;
}

const ms = (v) => `${Math.round(v ?? 0)} ms`;
const pct = (v) => `${((v ?? 0) * 100).toFixed(2)}%`;
const fix = (v, n = 2) => (v ?? 0).toFixed(n);

/** JMeter's Summary Report and Aggregate Report rows (per request + TOTAL). */
function reportRows(s, kind) {
  const total = { name: 'TOTAL', method: '', count: s.total, errors: s.errors, errorRate: s.errorRate, throughput: s.throughput, receivedKBps: s.receivedKBps, sentKBps: s.sentKBps, avgBytes: s.avgBytes, min: s.min, avg: s.avg, p50: s.p50, p90: s.p90, p95: s.p95, p99: s.p99, max: s.max, stdDev: s.stdDev };
  const rows = [...(s.requests ?? []), total];
  if (kind === 'report') {
    return { head: [t('perf.col.label'), t('perf.col.samples'), t('runner.avg'), t('perf.min'), t('perf.max'), t('perf.col.stdDev'), t('perf.col.error'), t('perf.throughput'), t('perf.col.recvKB'), t('perf.col.sentKB'), t('perf.col.avgBytes')],
      rows: rows.map((r) => [r.name, r.count, ms(r.avg), ms(r.min), ms(r.max), fix(r.stdDev), pct(r.errorRate), fix(r.throughput), fix(r.receivedKBps), fix(r.sentKBps), fix(r.avgBytes, 1)]) };
  }
  return { head: [t('perf.col.label'), t('perf.col.samples'), t('runner.avg'), t('perf.col.median'), t('perf.col.line', { p: 90 }), t('perf.col.line', { p: 95 }), t('perf.col.line', { p: 99 }), t('perf.min'), t('perf.max'), t('perf.col.error'), t('perf.throughput'), t('perf.col.recvKB'), t('perf.col.sentKB')],
    rows: rows.map((r) => [r.name, r.count, ms(r.avg), ms(r.p50), ms(r.p90), ms(r.p95), ms(r.p99), ms(r.min), ms(r.max), pct(r.errorRate), fix(r.throughput), fix(r.receivedKBps), fix(r.sentKBps)]) };
}

/** The results: a summary line, the listener tabs and the chosen listener. */
export function perfResultsHtml(r, cfg, h, ui) {
  const s = r.stats ?? {};
  const running = r.status === 'running';
  const checks = r.checks ?? [];
  const verdict = !running && checks.length ? (checks.every((x) => x.passed) ? 'pass' : 'fail') : null;
  const view = PERF_VIEWS.includes(cfg.perfView) ? cfg.perfView : 'summary';
  const card = (key, glyph, value, label, cls = '') => `<div class="perf-card ${cls}" data-perf-stat="${key}" title="${h(`${label}: ${value}`)}">${icon(glyph)}<b>${h(value)}</b><small>${h(label)}</small></div>`;
  const elapsedPct = cfg.loops > 0 && !running ? 100 : Math.min(100, ((s.elapsed ?? 0) / Math.max(1, cfg.durationSec)) * 100);
  const top = `<div class="run-summary"><span class="chip ${running ? 'warn' : verdict === 'fail' || (!verdict && s.errorRate > 0) ? 'danger' : 'ok'}" data-perf-verdict="${verdict ?? ''}">${icon(running ? 'hourglass' : verdict === 'fail' ? 'error' : 'check')}${h(verdict ? t(`perf.verdict.${verdict}`) : t(`runner.status.${r.status}`))}</span>
      <span class="stat">${icon('users')}<b>${h(`${s.active ?? 0} / ${cfg.users}`)}</b><small>${h(t('perf.activeUsers'))}</small></span><span class="stat">${icon('newRequest')}<b>${s.total ?? 0}</b><small>${h(t('perf.col.samples'))}</small></span><span class="stat">${icon('speed')}<b>${h(fix(s.throughput, 1))}</b><small>${h(t('perf.throughput'))}</small></span><span class="stat">${icon('clock')}<b>${h(ms(s.avg))}</b><small>${h(t('runner.avg'))}</small></span><span class="stat ${s.errorRate > 0 ? 'bad' : ''}">${icon('error')}<b>${h(pct(s.errorRate))}</b><small>${h(t('perf.errorRate'))}</small></span>
      <span class="grow"></span>${running ? `<button class="button danger" data-run-stop>${icon('stop')}<span>${h(t('runner.stop'))}</span></button>` : `<button class="button" data-run-again>${icon('refresh')}<span>${h(t('runner.again'))}</span></button>
        <button class="button" data-run-export="html" title="${h(t('perf.exportHtmlTip'))}">${icon('htmlFile')}<span>${h(t('perf.exportHtml'))}</span></button><button class="button" data-run-export="csv" title="${h(t('perf.exportCsvTip'))}">${icon('csvFile')}<span>CSV</span></button><button class="button" data-run-export="jtl" title="${h(t('perf.exportJtlTip'))}" ${r.samples?.length ? '' : 'disabled'}>${icon('list')}<span>JTL</span></button><button class="button" data-run-export="json">${icon('exportFile')}<span>JSON</span></button>`}</div>
    <div class="progress"><span style="width:${elapsedPct}%"></span></div>
    <div class="segmented perf-views">${PERF_VIEWS.map((v) => `<button class="segment ${view === v ? 'active' : ''}" data-perf-view="${v}">${icon({ summary: 'dashboard', report: 'table', aggregate: 'chart', graphs: 'trendUp', tree: 'tree', errors: 'error' }[v])}<span>${h(t(`perf.view.${v}`))}</span></button>`).join('')}</div>`;
  let body = '';
  if (view === 'summary') {
    const phases = PERF_PHASES.filter((p) => (s.phases?.[p] ?? 0) > 0);
    const phaseTotal = phases.reduce((a, p) => a + s.phases[p], 0) || 1;
    const fmt = (k, v) => (k === 'errorRate' ? pct(v) : k === 'throughput' ? fix(v) : k === 'apdex' ? fix(v, 3) : ms(v));
    const metricName = (k) => ({ errorRate: t('perf.errorRate'), throughput: t('perf.throughput'), avg: t('runner.avg'), max: t('perf.max'), stdDev: t('perf.col.stdDev'), apdex: 'Apdex' }[k] ?? k.toUpperCase());
    body = `<div class="perf-cards">
        ${card('total', 'newRequest', String(s.total ?? 0), t('perf.col.samples'))}${card('ok', 'check', String(s.ok ?? 0), t('perf.okSamples'))}${card('errors', 'error', String(s.errors ?? 0), t('runner.errors'), s.errors ? 'bad' : '')}
        ${card('successRate', 'check', pct(s.successRate), t('perf.successRate'))}${card('errorRate', 'error', pct(s.errorRate), t('perf.errorRate'), s.errorRate > 0 ? 'bad' : '')}${card('timeouts', 'hourglass', String(s.timeouts ?? 0), t('perf.timeouts'), s.timeouts ? 'bad' : '')}${card('assertionFailures', 'flag', String(s.assertionFailures ?? 0), t('perf.assertionFailures'), s.assertionFailures ? 'bad' : '')}
        ${card('throughput', 'speed', fix(s.throughput), t('perf.throughput'))}${card('peakThroughput', 'trendUp', String(s.peakThroughput ?? 0), t('perf.peakThroughput'))}${card('peakUsers', 'users', String(s.peakUsers ?? 0), t('perf.peakUsers'))}
        ${card('avg', 'clock', ms(s.avg), t('runner.avg'))}${card('min', 'clock', ms(s.min), t('perf.min'))}${card('max', 'clock', ms(s.max), t('perf.max'))}${card('stdDev', 'chart', fix(s.stdDev, 1), t('perf.col.stdDev'))}
        ${card('p50', 'chart', ms(s.p50), t('perf.col.median'))}${card('p75', 'chart', ms(s.p75), 'P75')}${card('p90', 'chart', ms(s.p90), 'P90')}${card('p95', 'chart', ms(s.p95), 'P95')}${card('p99', 'chart', ms(s.p99), 'P99')}
        ${card('latency', 'timer', ms(s.latency?.avg), t('perf.latency'))}${card('connect', 'network', ms(s.connect?.avg), t('perf.connectTime'))}
        ${card('apdex', 'check', fix(s.apdex, 3), `Apdex (T ${s.apdexT ?? cfg.apdexT} / F ${s.apdexF ?? cfg.apdexF} ms)`, s.apdex < 0.7 ? 'bad' : '')}
        ${card('bytesIn', 'download', formatBytes(s.bytesIn ?? 0), t('perf.received'))}${card('bytesOut', 'upload', formatBytes(s.bytesOut ?? 0), t('perf.sent'))}${card('receivedKBps', 'speed', `${fix(s.receivedKBps)} KB/s`, t('perf.col.recvKB'))}${card('avgBytes', 'size', formatBytes(Math.round(s.avgBytes ?? 0)), t('perf.col.avgBytes'))}
      </div>
      ${checks.length ? `<h4>${icon('flag')}<span>${h(t('perf.criteria'))}</span></h4><table class="kv-table ro perf-checks"><thead><tr><th>${h(t('perf.metric'))}</th><th>${h(t('perf.limit'))}</th><th>${h(t('perf.measured'))}</th><th>${h(t('perf.result'))}</th></tr></thead><tbody>${checks.map((x) => `<tr data-perf-check="${x.key}" class="${x.passed ? 'ok' : 'bad'}"><td>${h(t(`perf.th.${x.key}`))}</td><td>${h(`${x.op} ${x.limit} ${x.unit}`)}</td><td>${h(`${x.value.toFixed(x.unit === 'ms' ? 0 : x.unit ? 2 : 3)} ${x.unit}`)}</td><td><span class="badge ${x.passed ? 'ok' : 'bad'}">${h(t(x.passed ? 'perf.verdict.pass' : 'perf.verdict.fail'))}</span></td></tr>`).join('')}</tbody></table>` : ''}
      ${r.compare && Object.keys(r.compare).length ? `<h4>${icon('compare')}<span>${h(t('perf.compare'))}</span><small class="muted">${h(t('perf.compareWith', { when: new Date(r.compareAt).toLocaleString(locale()) }))}</small></h4><table class="kv-table ro perf-compare"><thead><tr><th>${h(t('perf.metric'))}</th><th>${h(t('perf.before'))}</th><th>${h(t('perf.after'))}</th><th>${h(t('perf.change'))}</th></tr></thead><tbody>${Object.entries(r.compare).map(([k, v]) => `<tr data-perf-compare="${k}"><td>${h(metricName(k))}</td><td>${h(fmt(k, v.before))}</td><td>${h(fmt(k, v.after))}</td><td class="${v.better == null ? '' : v.better ? 'ok' : 'bad'}">${h(`${v.delta >= 0 ? '+' : ''}${fmt(k, v.delta)}`)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${phases.length ? `<h4>${icon('timer')}<span>${h(t('perf.phases'))}</span></h4><div class="perf-phases" data-perf-phases>${phases.map((p) => `<i class="ph-${p}" style="width:${(s.phases[p] / phaseTotal) * 100}%" title="${h(`${t(`perf.phase.${p}`)} ${s.phases[p].toFixed(1)} ms`)}"></i>`).join('')}</div>
        <div class="perf-phase-legend">${phases.map((p) => `<span><i class="ph-${p}"></i>${h(t(`perf.phase.${p}`))} <b>${h(`${s.phases[p].toFixed(1)} ms`)}</b></span>`).join('')}</div>` : ''}
      <canvas class="perf-chart" data-perf-chart="time" height="200"></canvas>`;
  } else if (view === 'report' || view === 'aggregate') {
    const { head, rows } = reportRows(s, view);
    body = `<p class="muted small">${h(t(`perf.view.${view}Hint`))}</p><div class="perf-report-wrap"><table class="kv-table ro perf-report" data-perf-table="${view}"><thead><tr>${head.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells, i) => `<tr class="${i === rows.length - 1 ? 'total' : ''}">${cells.map((c) => `<td>${h(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  } else if (view === 'graphs') {
    body = PERF_CHARTS.map((k) => `<h4>${icon(k === 'histogram' ? 'chart' : 'trendUp')}<span>${h(t(`perf.chart.${k}`))}</span></h4><canvas class="perf-chart" data-perf-chart="${k}" height="190"></canvas><div class="chart-legend" data-perf-legend="${k}"></div>`).join('');
  } else if (view === 'tree') {
    const list = (r.samples ?? []).filter((x) => ui.treeFilter !== 'failed' || !x.ok);
    const shown = list.slice(-500).reverse();
    const pick = shown.find((x, i) => `${x.at}:${i}` === ui.treePick) ?? null;
    body = !r.samples ? `<div class="empty-hint">${icon('info')}<span>${h(t(running ? 'perf.treeRunning' : 'perf.treeNone'))}</span></div>`
      : `<div class="tw-line"><div class="segmented">${['all', 'failed'].map((k) => `<button class="segment ${(ui.treeFilter ?? 'all') === k ? 'active' : ''}" data-perf-tree-filter="${k}">${h(t(`tests.${k}`))}</button>`).join('')}</div><small class="muted">${h(t('perf.treeCount', { shown: shown.length, total: list.length, kept: r.samples.length }))}</small></div>
        <div class="perf-tree"><div class="perf-tree-list" data-perf-tree>${shown.map((x, i) => `<div class="perf-sample ${x.ok ? 'ok' : 'bad'} ${`${x.at}:${i}` === ui.treePick ? 'active' : ''}" data-perf-sample="${h(`${x.at}:${i}`)}">${icon(x.ok ? 'check' : 'error')}<span class="status ${/^\d+$/.test(x.code) ? statusClass(Number(x.code)) : 's5'}">${h(x.code)}</span><b>${h(x.label)}</b><span class="muted">${h(x.thread)}</span><span class="grow"></span><span class="muted">${h(ms(x.ms))}</span></div>`).join('')}</div>
        <div class="perf-tree-detail">${pick ? `<table class="kv-table ro">${[[t('perf.col.label'), pick.label], ['URL', `${pick.method} ${pick.url}`], [t('perf.status'), `${pick.code} ${pick.message ?? ''}`], [t('perf.result'), pick.ok ? t('perf.verdict.pass') : t('perf.verdict.fail')], [t('perf.failure'), pick.failure ?? '—'], [t('perf.started'), new Date(pick.at).toISOString()], [t('perf.elapsed'), ms(pick.ms)], [t('perf.latency'), ms(pick.latency)], [t('perf.connectTime'), ms(pick.connect)], [t('perf.received'), formatBytes(pick.bytes ?? 0)], [t('perf.sent'), formatBytes(pick.sent ?? 0)], [t('perf.thread'), pick.thread], [t('perf.activeUsers'), String(pick.users)]].map(([k, v]) => `<tr><th>${h(k)}</th><td class="mono">${h(v)}</td></tr>`).join('')}</table>` : `<p class="muted">${h(t('perf.treePick'))}</p>`}</div></div>`;
  } else {
    body = `<div class="perf-split">
      <div><h4>${icon('list')}<span>${h(t('perf.statuses'))}</span></h4><table class="kv-table ro" data-perf-statuses><thead><tr><th>${h(t('perf.status'))}</th><th>${h(t('perf.col.samples'))}</th><th>%</th></tr></thead><tbody>${Object.entries(s.statuses ?? {}).map(([k, n]) => `<tr><td><span class="status ${k === 'error' ? 's5' : statusClass(Number(k))}">${h(k === 'error' ? t('perf.sendError') : k)}</span></td><td>${n}</td><td>${h(pct(n / Math.max(1, s.total)))}</td></tr>`).join('')}</tbody></table></div>
      <div><h4>${icon('error')}<span>${h(t('perf.errors'))}</span></h4>${s.errorsTop?.length ? `<table class="kv-table ro" data-perf-errors><thead><tr><th>${h(t('perf.message'))}</th><th>${h(t('perf.col.samples'))}</th><th>%</th></tr></thead><tbody>${s.errorsTop.map((x) => `<tr><td class="mono">${h(x.message)}</td><td>${x.count}</td><td>${h(pct(x.count / Math.max(1, s.errors)))}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${h(t('perf.noErrors'))}</p>`}</div></div>`;
  }
  return `<div class="run-results perf">${top}<div class="perf-body" data-perf-body="${view}">${body}</div></div>`;
}

/** A line chart on a canvas: series [{ key | value(x), color, label }] over seconds; `unit` on the axis. */
function lineChart(canvas, sec, series, unit, css) {
  const w = canvas.clientWidth || 600;
  const hh = canvas.clientHeight || 190;
  canvas.width = w * devicePixelRatio; canvas.height = hh * devicePixelRatio;
  const g = canvas.getContext('2d');
  g.scale(devicePixelRatio, devicePixelRatio);
  g.clearRect(0, 0, w, hh);
  g.strokeStyle = css.getPropertyValue('--border') || '#ccc';
  g.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) { const y = 10 + ((hh - 30) * i) / 4; g.beginPath(); g.moveTo(48, y); g.lineTo(w - 10, y); g.stroke(); }
  const value = (s, x) => (s.value ? s.value(x) : x[s.key] ?? 0);
  const max = Math.max(1, ...sec.flatMap((x) => series.map((s) => value(s, x))));
  const xs = (i) => 48 + ((w - 58) * i) / Math.max(1, sec.length - 1);
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
    sec.forEach((x, i) => { const y = 10 + (hh - 30) * (1 - value(s, x) / max); if (i) g.lineTo(xs(i), y); else g.moveTo(xs(i), y); });
    g.stroke();
  }
  g.fillStyle = css.getPropertyValue('--muted') || '#888';
  g.font = '11px system-ui';
  g.fillText(`${Number.isInteger(max) ? max : max.toFixed(1)} ${unit}`, 2, 16);
  g.fillText('0', 36, hh - 18);
  if (sec.length) g.fillText(`${sec.length - 1} s`, w - 40, hh - 4);
}

function barChart(canvas, bars, css) {
  const w = canvas.clientWidth || 600;
  const hh = canvas.clientHeight || 190;
  canvas.width = w * devicePixelRatio; canvas.height = hh * devicePixelRatio;
  const g = canvas.getContext('2d');
  g.scale(devicePixelRatio, devicePixelRatio);
  g.clearRect(0, 0, w, hh);
  const max = Math.max(1, ...bars.map((b) => b.count));
  const bw = (w - 58) / Math.max(1, bars.length);
  g.font = '10px system-ui';
  bars.forEach((b, i) => {
    const bh = ((hh - 40) * b.count) / max;
    g.fillStyle = '#0090ff';
    g.fillRect(48 + i * bw + 2, hh - 24 - bh, bw - 4, bh);
    g.fillStyle = css.getPropertyValue('--muted') || '#888';
    g.fillText(b.to == null ? `≥${b.from}` : `${b.from}–${b.to}`, 48 + i * bw + 2, hh - 10);
    if (b.count) g.fillText(String(b.count), 48 + i * bw + 4, hh - 28 - bh);
  });
  g.fillText(`${max}`, 2, 16);
}

/** Draws every chart of the shown listener, and their legends. */
export function drawPerfCharts(host, r, h) {
  const s = r?.stats;
  if (!s) return;
  const css = getComputedStyle(host);
  const sec = s.seconds ?? [];
  const codes = [...new Set(sec.flatMap((x) => Object.keys(x.codes ?? {})))].sort();
  const defs = {
    time: { unit: 'ms', series: [{ key: 'avg', color: '#0090ff', label: t('runner.avg') }, { key: 'p90', color: '#12a594', label: 'P90' }, { key: 'p95', color: '#f76b15', label: 'P95' }, { key: 'p99', color: '#e5484d', label: 'P99' }] },
    threads: { unit: t('perf.usersUnit'), series: [{ key: 'users', color: '#8e4ec6', label: t('perf.activeUsers') }] },
    tps: { unit: '/s', series: [{ key: 'requests', color: '#30a46c', label: t('perf.rps') }, { key: 'errors', color: '#e5484d', label: t('runner.errors') }] },
    codes: { unit: '/s', series: codes.map((c) => ({ value: (x) => x.codes?.[c] ?? 0, color: CODE_COLORS[c[0]] ?? '#8b8d98', label: c })) },
    bytes: { unit: 'KB/s', series: [{ value: (x) => (x.bytes ?? 0) / 1024, color: '#0090ff', label: t('perf.received') }] },
  };
  for (const canvas of host.querySelectorAll('[data-perf-chart]')) {
    const kind = canvas.dataset.perfChart;
    if (kind === 'histogram') barChart(canvas, s.histogram ?? [], css);
    else lineChart(canvas, sec, defs[kind].series, defs[kind].unit, css);
    const legend = host.querySelector(`[data-perf-legend="${kind}"]`);
    if (legend && defs[kind]) legend.innerHTML = defs[kind].series.map((x) => `<span class="lg"><i style="background:${x.color}"></i>${h(x.label)}</span>`).join('');
  }
}
