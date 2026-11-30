// The Collection Runner tab: what to run (collection / folder, the requests in order — uncheck or drag to change),
// how (iterations, delay, data file CSV/JSON with a preview, environment, keep variable values, persist responses,
// stop on error, skip scripts), then the run: progress, the results by iteration (status, time, size, tests),
// filters, export as JSON, run again. With `performance`: a JMeter-style load test (perfview.js: thread group, timers,
// CSV data set, assertions, pass criteria; listeners: summary, Summary/Aggregate Report, graphs, results tree, errors),
// of a collection / folder or of one request (cfg.adhoc), with HTML, CSV, JTL and JSON reports.
import { icon } from '../icons.js';
import { t, formatBytes, getLanguage, locale } from '../i18n.js';
import { compareRuns, evaluateThresholds, parseDataFile, runCollection, runOrder, runPerformance, samplesToJtl } from '../runner/runner.js';
import { drawPerfCharts, perfConfigHtml, perfDefaults, perfOptions, perfResultsHtml } from './perfview.js';
import { perfReportCsv, perfReportHtml } from '../runner/perfreport.js';
import { statusClass } from './response.js';
import { methodBadge } from '../panels/sidebar.js';
import { findItem } from '../workspace/model.js';

export function mountRunner(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const cfg = (tab.config ??= {});
  cfg.iterations ??= 1;
  cfg.delayMs ??= 0;
  cfg.environmentId ??= W.state.meta.activeEnvironment ?? '';
  cfg.keepVariableValues ??= true;
  cfg.persistResponses ??= false;
  perfDefaults(cfg);
  tab.run ??= cfg.result ?? null;
  let abort = null;
  let filter = 'all';
  const open = new Set();
  // the performance listeners' own state: the results tree's filter and chosen sample
  const ui = { treeFilter: 'all', treePick: null };
  // cfg.adhoc: one request measured on its own (the request tab's draft, saved or not) — a collection of one request
  // that is not in the workspace (made by services.openRequestPerformance)
  const col = () => cfg.adhoc ?? W.collection(cfg.collectionId);
  const adhocRequest = () => (cfg.adhoc ? findItem(cfg.adhoc, cfg.adhocRequestId)?.item ?? cfg.adhoc.item?.[0] : null);
  const targetKey = () => (cfg.adhoc ? `request:${cfg.adhocRequestId ?? ''}` : `collection:${cfg.collectionId}:${cfg.folderId ?? ''}`);
  const targetName = () => (cfg.adhoc ? adhocRequest()?.name ?? '' : col()?.info.name ?? '');

  /**
   * A collection may carry a performance preset (mypm.perfPreset: settings, thresholds, { useMock, mockDelayMs,
   * mockJitterMs }) and sample data (mypm.sampleData: { name, text }) — the samples do. The preset is applied once,
   * when the performance test of that collection opens; the sample data with it (or by its button).
   */
  function applyPreset() {
    const c = col();
    const preset = c?.mypm?.perfPreset;
    if (!cfg.performance || !preset || cfg.presetFor === c.info._postman_id) return;
    const { useMock, mockDelayMs, mockJitterMs, thresholds, ...rest } = preset;
    Object.assign(cfg, rest);
    cfg.thresholds = { ...(thresholds ?? {}) };
    cfg.presetFor = c.info._postman_id;
    if (c.mypm?.sampleData && preset.useSampleData !== false) useSampleData();
  }
  function useSampleData() {
    const d = col()?.mypm?.sampleData;
    if (!d) return;
    cfg.dataText = d.text;
    cfg.dataName = d.name;
    parseData();
    if (!cfg.performance && cfg.data) cfg.iterations = cfg.data.length || 1;
  }

  function order() {
    const c = col();
    if (!c) return [];
    const all = runOrder(c, cfg.folderId);
    if (cfg.order) { const pos = new Map(cfg.order.map((id, i) => [id, i])); all.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9)); }
    return all;
  }

  function configHtml() {
    const c = col();
    const list = order();
    const off = new Set(cfg.unchecked ?? []);
    const folders = [];
    const visit = (node, prefix) => { for (const it of node.item ?? []) if (it.item) { folders.push([it.id, `${prefix}${it.name}`]); visit(it, `${prefix}${it.name} / `); } };
    if (c) visit(c, '');
    const num = (key, label, min, max, unit = '') => `<div class="row"><span class="row-label">${icon(`run-${key}`)}<span>${h(t(label))}</span></span><span class="row-control"><input type="number" class="num" data-run-set="${key}" value="${h(cfg[key])}" min="${min}" max="${max}" />${unit ? `<small class="muted">${h(unit)}</small>` : ''}</span></div>`;
    const check = (key, label) => `<label class="tw-check" title="${h(t(`${label}Tip`, null, ''))}"><input type="checkbox" data-run-set="${key}" ${cfg[key] ? 'checked' : ''} /><span>${h(t(label))}</span></label>`;
    const req = adhocRequest();
    return `<div class="runner-config">
      <div class="rq-settings">
        ${req ? `<div class="row"><span class="row-label">${icon('newRequest')}<span>${h(t('perf.target'))}</span></span><span class="row-control perf-target">${methodBadge(req)}<b>${h(req.name)}</b><span class="mono muted">${h(typeof req.request?.url === 'string' ? req.request.url : req.request?.url?.raw ?? '')}</span></span></div>`
        : `<div class="row"><span class="row-label">${icon('collection')}<span>${h(t('runner.collection'))}</span></span><span class="row-control"><select data-run-set="collectionId">${W.state.collections.map((x) => `<option value="${h(x.info._postman_id)}" ${x.info._postman_id === cfg.collectionId ? 'selected' : ''}>${h(x.info.name)}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('folder')}<span>${h(t('runner.folder'))}</span></span><span class="row-control"><select data-run-set="folderId"><option value="">${h(t('runner.allFolders'))}</option>${folders.map(([id, name]) => `<option value="${h(id)}" ${id === cfg.folderId ? 'selected' : ''}>${h(name)}</option>`).join('')}</select></span></div>`}
        <div class="row"><span class="row-label">${icon('environment')}<span>${h(t('runner.environment'))}</span></span><span class="row-control"><select data-run-set="environmentId"><option value="">${h(t('env.noEnvironment'))}</option>${W.state.environments.map((e) => `<option value="${h(e.id)}" ${e.id === cfg.environmentId ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</select></span></div>
        ${cfg.performance ? '' : `${num('iterations', 'runner.iterations', 1, 100000)}${num('delayMs', 'runner.delay', 0, 600000, 'ms')}`}
        <div class="row"><span class="row-label">${icon('csvFile')}<span>${h(t('runner.data'))}</span></span><span class="row-control"><button class="small-button" data-run-data>${icon('folderOpen')}<span>${h(cfg.dataName ?? t('runner.chooseData'))}</span></button>${cfg.data ? `<button class="icon-button" data-run-data-clear title="${h(t('kv.clearFiles'))}">${icon('close')}</button><small class="muted">${h(t('runner.rows', { n: cfg.data.length }))}</small>` : ''}${col()?.mypm?.sampleData && cfg.dataName !== col().mypm.sampleData.name ? `<button class="small-button" data-run-sample-data title="${h(t('runner.sampleDataTip'))}">${icon('samples')}<span>${h(t('runner.sampleData', { name: col().mypm.sampleData.name }))}</span></button>` : ''}</span></div>
        ${cfg.data ? `<div class="data-preview"><table class="kv-table ro"><thead><tr>${Object.keys(cfg.data[0] ?? {}).map((k) => `<th>${h(k)}</th>`).join('')}</tr></thead><tbody>${cfg.data.slice(0, 5).map((r) => `<tr>${Object.values(r).map((v) => `<td>${h(typeof v === 'object' ? JSON.stringify(v) : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
        ${cfg.performance ? perfConfigHtml(cfg, h) : `${check('keepVariableValues', 'runner.keepVars')}${check('persistResponses', 'runner.persist')}${check('stopOnError', 'runner.stopOnError')}${check('stopOnFailure', 'runner.stopOnFailure')}${check('skipScripts', 'runner.skipScripts')}`}
      </div>
      <div class="run-order"><div class="tw-line"><b>${h(t('runner.order', { n: list.length - off.size }))}</b><span class="grow"></span><button class="small-button" data-run-all>${icon('selectAll')}<span>${h(t('runner.selectAll'))}</span></button><button class="small-button" data-run-none>${icon('deselect')}<span>${h(t('runner.deselect'))}</span></button><button class="small-button" data-run-reset>${icon('undo')}<span>${h(t('runner.resetOrder'))}</span></button></div>
        <div class="run-list">${list.map((r) => `<label class="list-row" draggable="true" data-run-item="${h(r.id)}"><input type="checkbox" data-run-check="${h(r.id)}" ${off.has(r.id) ? '' : 'checked'} />${icon('grip')}${methodBadge(r)}<span class="tree-name">${h(r.name)}</span></label>`).join('') || `<div class="empty-hint">${icon('info')}<span>${h(t('runner.noRequests'))}</span></div>`}</div></div>
      <div class="tw-line run-go"><button class="button primary big" data-run-go ${list.length ? '' : 'disabled'}>${icon(cfg.performance ? 'performance' : 'run')}<span>${h(t(cfg.performance ? 'perf.start' : 'runner.start', { name: targetName() }))}</span></button>
        ${cfg.adhoc ? '' : !cfg.performance ? `<button class="button" data-run-perf>${icon('performance')}<span>${h(t('perf.title'))}</span></button>` : `<button class="button" data-run-func>${icon('run')}<span>${h(t('runner.functional'))}</span></button>`}</div></div>`;
  }

  function resultsHtml() {
    const r = tab.run;
    if (!r) return `<div class="empty-hint">${icon(cfg.performance ? 'performance' : 'run')}<span>${h(t(cfg.performance ? 'perf.hint' : 'runner.hint'))}</span></div>`;
    if (r.perf) return perfResultsHtml(r, cfg, h, ui);
    const total = r.iterations * Math.max(1, order().length - (cfg.unchecked?.length ?? 0));
    const done = r.results.length;
    const pct = Math.min(100, Math.round((done / Math.max(1, total)) * 100));
    const pick = (x) => filter === 'all' || (filter === 'passed' && x.failed === 0 && !x.error) || (filter === 'failed' && (x.failed > 0 || x.error)) || (filter === 'skipped' && x.skipped);
    const byIt = new Map();
    for (const x of r.results.filter(pick)) { if (!byIt.has(x.iteration)) byIt.set(x.iteration, []); byIt.get(x.iteration).push(x); }
    return `<div class="run-results">
      <div class="run-summary"><span class="chip ${r.status === 'running' ? 'warn' : r.stats.failed || r.stats.errors ? 'danger' : 'ok'}">${icon(r.status === 'running' ? 'hourglass' : r.stats.failed || r.stats.errors ? 'error' : 'check')}${h(t(`runner.status.${r.status}`))}</span>
        <span class="stat">${icon('newRequest')}<b>${r.stats.requests}</b><small>${h(t('runs.requests'))}</small></span><span class="stat ok">${icon('check')}<b>${r.stats.passed}</b><small>${h(t('runs.passed'))}</small></span><span class="stat bad">${icon('error')}<b>${r.stats.failed}</b><small>${h(t('runs.failed'))}</small></span><span class="stat">${icon('warning')}<b>${r.stats.errors}</b><small>${h(t('runner.errors'))}</small></span><span class="stat">${icon('clock')}<b>${h(`${r.stats.avg ?? (r.stats.requests ? Math.round(r.stats.time / r.stats.requests) : 0)} ms`)}</b><small>${h(t('runner.avg'))}</small></span><span class="stat">${icon('timer')}<b>${h(`${((r.duration ?? Date.now() - r.at) / 1000).toFixed(1)} s`)}</b><small>${h(t('runs.duration'))}</small></span>
        <span class="grow"></span>${r.status === 'running' ? `<button class="button danger" data-run-stop>${icon('stop')}<span>${h(t('runner.stop'))}</span></button>` : `<button class="button" data-run-again>${icon('refresh')}<span>${h(t('runner.again'))}</span></button><button class="button" data-run-export>${icon('exportFile')}<span>${h(t('runner.export'))}</span></button>`}</div>
      <div class="progress"><span style="width:${pct}%"></span></div>
      <div class="segmented">${['all', 'passed', 'failed', 'skipped'].map((k) => `<button class="segment ${filter === k ? 'active' : ''}" data-run-filter="${k}">${h(t(`tests.${k}`))}</button>`).join('')}</div>
      ${[...byIt].map(([it, rows]) => `<h4>${icon('repeat')}<span>${h(t('runner.iteration', { n: it + 1 }))}</span></h4>${rows.map((x, i) => {
        const key = `${it}:${i}:${x.id}`;
        return `<div class="run-row ${x.error || x.failed ? 'bad' : 'ok'}" data-run-row="${h(key)}"><span class="status ${x.error ? 's5' : statusClass(x.status ?? 0)}">${h(x.error ? x.error.code : x.skipped ? 'SKIP' : x.status)}</span><b>${h(x.name)}</b><span class="mono muted grow">${h(`${x.method} ${x.url ?? ''}`)}</span><span class="muted">${h(x.time != null ? `${x.time} ms` : '')}</span><span class="muted">${h(x.size != null ? formatBytes(x.size) : '')}</span><span class="badge ${x.failed ? 'bad' : ''}">${x.passed}/${x.tests.length}</span></div>
          ${open.has(key) ? `<div class="run-detail">${x.error ? `<p class="bad mono">${h(x.error.message)}</p>` : ''}${x.scriptErrors.map((e) => `<p class="bad mono">${h(`${e.eventName} (${e.where}): ${e.name}: ${e.message}`)}</p>`).join('')}${x.tests.map((tt) => `<div class="test-row ${tt.skipped ? 'skip' : tt.passed ? 'ok' : 'bad'}"><span class="badge-test">${tt.skipped ? 'SKIPPED' : tt.passed ? 'PASS' : 'FAIL'}</span><span>${h(tt.name)}</span>${tt.error ? `<span class="mono muted">| ${h(tt.error)}</span>` : ''}</div>`).join('')}${x.responseBody != null ? `<details><summary>${h(t('console.responseBody'))}</summary><pre class="raw">${h(x.responseBody.slice(0, 20000))}</pre></details>` : ''}</div>` : ''}`;
      }).join('')}`).join('')}</div>`;
  }

  function draw() {
    const scroll = host.querySelector('.runner-right')?.scrollTop ?? 0;
    host.innerHTML = `<div class="runner ${cfg.performance ? 'is-perf' : ''}"><div class="view-head"><h2>${icon(cfg.performance ? 'performance' : 'run')}<span>${h(t(cfg.performance ? 'perf.title' : 'runner.title'))}</span><small class="muted">${h(targetName())}</small></h2></div>
      <div class="runner-split"><section class="runner-left">${cfg.result ? `<p class="muted">${h(t('runner.pastRun', { when: new Date(cfg.result.at).toLocaleString(locale()) }))}</p>` : configHtml()}</section><section class="runner-right">${resultsHtml()}</section></div></div>`;
    host.querySelector('.runner-right').scrollTop = scroll;
    if (tab.run?.perf) drawPerfCharts(host, tab.run, h);
  }
  let drawTimer = 0;
  const drawSoon = () => { clearTimeout(drawTimer); drawTimer = setTimeout(draw, 120); };

  async function start() {
    const c = col();
    if (!c) return;
    const off = new Set(cfg.unchecked ?? []);
    const requests = order().filter((r) => !off.has(r.id)).map((r) => r.id);
    abort = new AbortController();
    if (cfg.performance) {
      // a sample that answers from its own mock server: start it first (its address goes into {{mockUrl}})
      const preset = c.mypm?.perfPreset;
      if (preset?.useMock && !cfg.adhoc) { try { await app.services.ensureMock(c, { delayMs: preset.mockDelayMs ?? 0, jitterMs: preset.mockJitterMs ?? 0 }); } catch (error) { app.showError('error.run', error); return; } }
      tab.run = { perf: true, status: 'running', at: Date.now(), stats: null };
      draw();
      try {
        const { samples, ...res } = await runPerformance({ app, collection: c, folderId: cfg.folderId || null, requests, environmentId: cfg.environmentId || null, ...perfOptions(cfg), signal: abort.signal, onTick: (stats) => { tab.run.stats = stats; drawSoon(); } });
        const checks = evaluateThresholds(res, cfg.thresholds);
        // the last earlier run of the same target (collection / folder, or this request)
        const previous = W.state.runs.find((x) => x.source === 'performance' && x.perf?.target === targetKey());
        const compare = previous ? compareRuns(previous.perf, res) : null;
        // the sample log (results tree, JTL) stays with the tab: the workspace keeps the numbers only
        tab.run = { perf: true, status: abort.signal.aborted ? 'stopped' : 'finished', at: res.started, duration: res.duration, stats: res, checks, compare, compareAt: previous?.at ?? null, samples };
        const passed = checks.every((x) => x.passed);
        W.state.runs.unshift({ id: `perf-${res.started}`, at: res.started, collectionId: cfg.adhoc ? null : c.info._postman_id, name: targetName(), iterations: 0, duration: res.duration, source: 'performance', stats: { requests: res.total, passed: res.total - res.errors, failed: res.errors, errors: res.errors, time: 0 }, results: [],
          perf: { target: targetKey(), users: cfg.users, durationSec: cfg.durationSec, profile: cfg.profile, rampUpSec: cfg.rampUpSec, loops: cfg.loops, total: res.total, avg: res.avg, p50: res.p50, p90: res.p90, p95: res.p95, p99: res.p99, min: res.min, max: res.max, stdDev: res.stdDev, throughput: res.throughput, errorRate: res.errorRate, apdex: res.apdex, checks, verdict: checks.length ? (passed ? 'pass' : 'fail') : null } });
        if (W.state.runs.length > 200) W.state.runs.length = 200;
        W.changed('runs');
        if (checks.length) app.notify(passed ? 'success' : 'warning', t(passed ? 'perf.passedAll' : 'perf.failedSome', { n: checks.filter((x) => !x.passed).length }));
      } catch (error) { app.showError('error.run', error); tab.run.status = 'error'; }
      abort = null; draw();
      return;
    }
    tab.connected = true;
    app.renderTabsBar();
    const run = await runCollection({
      app, collection: c, folderId: cfg.folderId || null, requests, environmentId: cfg.environmentId || null, iterations: Number(cfg.iterations) || 1, data: cfg.data,
      delayMs: Number(cfg.delayMs) || 0, keepVariableValues: cfg.keepVariableValues, persistResponses: cfg.persistResponses, stopOnError: cfg.stopOnError, stopOnFailure: cfg.stopOnFailure, skipScripts: cfg.skipScripts, signal: abort.signal,
      onEvent: (e) => { tab.run = e.run; if (e.type !== 'request') drawSoon(); },
    });
    abort = null;
    tab.connected = false;
    app.renderTabsBar();
    W.state.runs.unshift({ ...run, results: run.results.map((x) => ({ ...x, responseBody: null, requestBody: null })) });
    if (W.state.runs.length > 200) W.state.runs.length = 200;
    W.changed('runs');
    app.state.lastResult = { item: { name: run.name }, tests: run.results.flatMap((x) => x.tests.map((tt) => ({ ...tt, name: `${x.name} › ${tt.name}`, error: tt.error ? { message: tt.error } : null }))) };
    app.notify(run.stats.failed || run.stats.errors ? 'warning' : 'success', t('runner.done', { requests: run.stats.requests, passed: run.stats.passed, failed: run.stats.failed }));
    draw();
  }

  async function chooseData() {
    let file;
    if (app.desktop) { const [path] = await app.native.chooseFiles(app.settings().lastDirectory, [{ name: 'CSV / JSON', extensions: ['csv', 'json', 'txt'] }], false).catch(() => [null]); if (!path) return; file = { name: path.split(/[\\/]/).pop(), text: await app.native.readTextFile(path, '') }; }
    else { const [f] = await app.native.pickWithInput('.csv,.json,.txt', false); if (!f) return; file = { name: f.name, text: await f.text() }; }
    cfg.dataText = file.text;
    cfg.dataName = file.name;
    parseData();
    if (!cfg.performance && cfg.data) cfg.iterations = cfg.data.length || 1;
    draw();
  }

  /** (Re)reads the data file with the CSV Data Set settings (delimiter, variable names, first line). */
  function parseData() {
    if (cfg.dataText == null) return;
    try { cfg.data = parseDataFile(cfg.dataText, cfg.dataName ?? '', { delimiter: cfg.dataDelimiter, variableNames: cfg.dataVariables, ignoreFirstLine: cfg.dataIgnoreFirst }); } catch (error) { delete cfg.data; app.showError('error.data', error, cfg.dataName); }
  }

  /** The report of the shown run: json (everything), html (a page to read or share), csv (per request and per second). */
  function reportOf(format) {
    const r = tab.run;
    if (format === 'json' || !r.perf) return { text: JSON.stringify(r, null, 2), mime: 'application/json' };
    // JTL: JMeter's results file (CSV), one line per sample
    if (format === 'jtl') return { text: samplesToJtl(r.samples), mime: 'text/csv' };
    const report = { name: targetName(), at: r.at, lang: getLanguage(), config: { ...perfOptions(cfg), data: undefined, dataName: cfg.dataName ?? null }, stats: r.stats, checks: r.checks, compare: r.compare };
    return format === 'csv' ? { text: perfReportCsv(report), mime: 'text/csv' } : { text: perfReportHtml(report, t), mime: 'text/html' };
  }

  async function exportRun(format = 'json') {
    const r = tab.run;
    const { text, mime } = reportOf(format);
    const name = `${(targetName() || 'run').replace(/[\\/:*?"<>|]+/g, '_')}.${r.perf ? 'performance' : 'run'}.${format}`;
    if (app.desktop) { const path = await app.native.chooseSavePath(name, [format]); if (path) { await app.native.writeTextFile(path, text, ''); app.notify('success', t('notice.exported', { name })); } }
    else await app.native.saveFileWeb(new Blob([text], { type: mime }), { name, saveAs: true, mime });
  }

  const onClick = (e) => {
    const el = e.target;
    if (el.closest('[data-run-go]') || el.closest('[data-run-again]')) { if (cfg.result) { delete cfg.result; } return start(); }
    if (el.closest('[data-run-stop]')) { abort?.abort(); return undefined; }
    if (el.closest('[data-run-perf]')) { cfg.performance = true; tab.run = null; applyPreset(); draw(); return undefined; }
    if (el.closest('[data-run-func]')) { cfg.performance = false; tab.run = null; draw(); return undefined; }
    if (el.closest('[data-run-data]')) return chooseData();
    if (el.closest('[data-run-sample-data]')) { useSampleData(); draw(); return undefined; }
    if (el.closest('[data-run-data-clear]')) { delete cfg.data; delete cfg.dataName; delete cfg.dataText; draw(); return undefined; }
    const pv = el.closest('[data-perf-view]');
    if (pv) { cfg.perfView = pv.dataset.perfView; draw(); return undefined; }
    const tf = el.closest('[data-perf-tree-filter]');
    if (tf) { ui.treeFilter = tf.dataset.perfTreeFilter; ui.treePick = null; draw(); return undefined; }
    const sample = el.closest('[data-perf-sample]');
    if (sample) { ui.treePick = sample.dataset.perfSample; draw(); return undefined; }
    if (el.closest('[data-run-export]')) return exportRun(el.closest('[data-run-export]').dataset.runExport || 'json');
    if (el.closest('[data-run-all]')) { cfg.unchecked = []; draw(); return undefined; }
    if (el.closest('[data-run-none]')) { cfg.unchecked = order().map((r) => r.id); draw(); return undefined; }
    if (el.closest('[data-run-reset]')) { delete cfg.order; draw(); return undefined; }
    const f = el.closest('[data-run-filter]');
    if (f) { filter = f.dataset.runFilter; draw(); return undefined; }
    const row = el.closest('[data-run-row]');
    if (row) { const k = row.dataset.runRow; if (open.has(k)) open.delete(k); else open.add(k); draw(); }
    return undefined;
  };
  const onChange = (e) => {
    const el = e.target;
    if (el.matches('[data-run-set]')) {
      const k = el.dataset.runSet;
      cfg[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
      if (k === 'collectionId') { cfg.folderId = ''; delete cfg.order; cfg.unchecked = []; applyPreset(); tab.title = `${t('runner.title')} · ${col()?.info.name ?? ''}`; app.renameTab(tab); }
      if (['dataDelimiter', 'dataVariables', 'dataIgnoreFirst'].includes(k)) parseData();
      if (['collectionId', 'folderId', 'timerMode', 'dataDelimiter', 'dataVariables', 'dataIgnoreFirst'].includes(k)) draw();
      return;
    }
    if (el.matches('[data-run-th]')) { cfg.thresholds = { ...cfg.thresholds, [el.dataset.runTh]: el.value === '' ? '' : Number(el.value) }; return; }
    if (el.matches('[data-run-check]')) { const s = new Set(cfg.unchecked ?? []); if (el.checked) s.delete(el.dataset.runCheck); else s.add(el.dataset.runCheck); cfg.unchecked = [...s]; }
  };
  let dragId = null;
  const onDragStart = (e) => { const row = e.target.closest?.('[data-run-item]'); if (row) { dragId = row.dataset.runItem; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } };
  const onDragOver = (e) => { if (dragId && e.target.closest?.('[data-run-item]')) e.preventDefault(); };
  const onDrop = (e) => {
    const row = e.target.closest?.('[data-run-item]');
    if (!dragId || !row) return;
    e.preventDefault();
    const ids = order().map((r) => r.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(row.dataset.runItem);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    cfg.order = ids;
    dragId = null;
    draw();
  };
  applyPreset();
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('dragstart', onDragStart);
  host.addEventListener('dragover', onDragOver);
  host.addEventListener('drop', onDrop);
  draw();
  // report(format): the text an export would save (html, csv, jtl, json) — for tests and the print path
  return { redraw: draw, report: (format) => (tab.run ? reportOf(format).text : null), closing() { abort?.abort(); }, destroy() { abort?.abort(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); } };
}
