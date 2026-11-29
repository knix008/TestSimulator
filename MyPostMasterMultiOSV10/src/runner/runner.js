// The Collection Runner: runs the requests of a collection or folder in order (or the chosen ones), for a number of
// iterations, each with one row of a data file (CSV / JSON) as data variables, with a delay between requests;
// pm.execution.setNextRequest() jumps (by name or id; null stops), skipRequest skips. Variables changed by the
// scripts stay (Keep variable values) or are put back at the end. Also Postman's performance test: virtual users
// running the requests in a loop for a duration (fixed, ramp up, spike, peak), with response times, throughput and
// errors per second.
import { allRequests, findItem, isRequest } from '../workspace/model.js';
import { executeRequest, scopesFor } from './execute.js';

/**
 * CSV (RFC 4180 quotes) or JSON (array of objects) → rows of { variable: value }. CSV options, like JMeter's CSV Data
 * Set Config: delimiter (',' ';' '\t' '|' or 'auto' — the one the first line has most of), variableNames ('a,b,c': the
 * names, the first line is data — unless ignoreFirstLine), and without variableNames the first line is the header.
 */
export function parseDataFile(text, name = '', options = {}) {
  const src = String(text ?? '').replace(/^﻿/, '');
  if (/\.json$/i.test(name) || /^\s*[[{]/.test(src)) {
    const data = JSON.parse(src);
    if (!Array.isArray(data)) throw new Error('JSON data must be an array of objects');
    return data.map((row) => (row && typeof row === 'object' ? row : { value: row }));
  }
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const TAB = '\t';
  const delimiter = options.delimiter && options.delimiter !== 'auto' ? (options.delimiter === '\\t' ? TAB : options.delimiter) : [',', ';', TAB, '|'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => x !== ''));
  if (!clean.length) return [];
  const names = String(options.variableNames ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const [head, ...body] = names.length ? [names, ...(options.ignoreFirstLine ? clean.slice(1) : clean)] : clean;
  return body.map((r) => Object.fromEntries(head.map((k, i) => [k.trim(), r[i] ?? ''])));
}

/** The requests a run goes through: those under `folderId` (or the whole collection), in tree order. */
export function runOrder(collection, folderId = null) {
  const node = folderId ? findItem(collection, folderId)?.item ?? collection : collection;
  return isRequest(node) ? [node] : allRequests(node).filter((r) => ['http', 'graphql', undefined].includes(r.mypm?.protocol));
}

const sleep = (ms, signal) => new Promise((resolve) => { if (!ms) return resolve(); const timer = setTimeout(resolve, ms); signal?.addEventListener?.('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); return undefined; });

/**
 * Runs. opts = { app, collection, folderId, requests (ids, default all in order), environmentId, iterations, data (rows),
 * delayMs, keepVariableValues, stopOnError, stopOnFailure, skipScripts, persistResponses, signal, onEvent(e) }.
 * Events: { type: 'start' | 'iteration' | 'request' | 'result' | 'done', … }. Returns the run record.
 */
export async function runCollection(opts) {
  const { app, collection } = opts;
  const workspace = app.workspace;
  const order = runOrder(collection, opts.folderId).filter((r) => !opts.requests || opts.requests.includes(r.id));
  const data = opts.data?.length ? opts.data : null;
  const iterations = Math.max(1, opts.iterations ?? (data ? data.length : 1));
  const before = opts.keepVariableValues === false ? structuredClone(workspace.state.current) : null;
  const run = {
    id: `run-${Date.now().toString(36)}`, at: Date.now(), collectionId: collection.info._postman_id, name: collection.info.name, folderId: opts.folderId ?? null, environmentId: opts.environmentId ?? null,
    iterations, delayMs: opts.delayMs ?? 0, results: [], stats: { requests: 0, passed: 0, failed: 0, skipped: 0, errors: 0, time: 0 }, status: 'running', source: opts.source ?? 'runner',
  };
  const emit = (e) => opts.onEvent?.({ ...e, run });
  emit({ type: 'start' });
  const local = {};
  const byName = new Map(order.map((r) => [r.name, r]));
  const byId = new Map(order.map((r) => [r.id, r]));
  try {
    outer: for (let it = 0; it < iterations; it += 1) {
      emit({ type: 'iteration', iteration: it });
      let i = 0;
      let guard = 0;
      while (i < order.length) {
        if (opts.signal?.aborted) { run.status = 'stopped'; break outer; }
        if ((guard += 1) > 10000) throw new Error('setNextRequest loop: more than 10000 requests in one iteration');
        const item = order[i];
        emit({ type: 'request', iteration: it, item });
        const result = await executeRequest(item, {
          workspace, collection, settings: app.settings(), sandbox: app.sandbox, environmentId: opts.environmentId ?? null,
          iterationData: data ? data[it % data.length] : null, iteration: it, iterationCount: iterations, local,
          network: app.services.networkOptions(item), console: (entry) => app.logConsole({ ...entry, source: `runner:${entry.source ?? ''}` }), skipScripts: opts.skipScripts,
        });
        const rec = summarize(result, it, opts.persistResponses);
        run.results.push(rec);
        run.stats.requests += result.skipped ? 0 : 1;
        run.stats.skipped += result.skipped ? 1 : 0;
        run.stats.passed += rec.passed;
        run.stats.failed += rec.failed;
        run.stats.errors += result.error ? 1 : 0;
        run.stats.time += rec.time ?? 0;
        app.logConsole({ kind: 'network', method: rec.method, url: rec.url, status: rec.status, time: rec.time, size: rec.size, response: result.response, error: result.error, request: item.name });
        emit({ type: 'result', iteration: it, item, result: rec });
        if ((opts.stopOnError && result.error) || (opts.stopOnFailure && rec.failed)) { run.status = 'stopped'; break outer; }
        if (result.nextRequest !== undefined) {
          if (result.nextRequest === null) break;
          const next = byName.get(result.nextRequest) ?? byId.get(result.nextRequest);
          if (!next) { app.logConsole({ level: 'warn', text: `setNextRequest: no request named "${result.nextRequest}" in this run`, at: Date.now() }); i += 1; } else i = order.indexOf(next);
        } else i += 1;
        if (opts.delayMs && i < order.length) await sleep(opts.delayMs, opts.signal);
      }
    }
    if (run.status === 'running') run.status = 'finished';
  } catch (error) {
    run.status = 'error';
    run.error = String(error?.message ?? error);
  } finally {
    run.duration = Date.now() - run.at;
    run.stats.avg = run.stats.requests ? Math.round(run.stats.time / run.stats.requests) : 0;
    if (before) { workspace.state.current = before; workspace.changed('current'); }
    emit({ type: 'done' });
  }
  return run;
}

function summarize(result, iteration, keepBody) {
  const r = result.response;
  const passed = result.tests.filter((x) => x.passed && !x.skipped).length;
  const failed = result.tests.filter((x) => !x.passed && !x.skipped).length + (result.scriptErrors?.length ?? 0);
  return {
    id: result.item.id, name: result.item.name, iteration, method: result.resolved?.method ?? result.item.request?.method, url: result.resolved?.url ?? result.item.request?.url?.raw,
    status: r?.status ?? null, statusText: r?.statusText ?? '', time: r ? Math.round(r.time) : null, size: r?.size?.body ?? null, error: result.error, skipped: result.skipped,
    tests: result.tests.map((x) => ({ name: x.name, passed: x.passed, skipped: x.skipped, error: x.error?.message ?? null })), scriptErrors: result.scriptErrors ?? [], passed, failed,
    requestHeaders: result.resolved?.headers ?? [], requestBody: keepBody ? (result.response?.request?.bodyText ?? null) : null,
    responseHeaders: keepBody ? r?.headers ?? [] : [], responseBody: keepBody && r?.text != null ? r.text.slice(0, 200000) : null,
  };
}

/**
 * The virtual users (JMeter: threads) active at second `t`. profile: fixed (all of them, after a linear ramp-up of
 * `rampUpSec` like a JMeter Thread Group), ramp (up over the first quarter), spike (20 % then everyone in the middle
 * fifth), peak (up, hold, down).
 */
export function usersAt(profile, users, duration, t, rampUpSec = 0) {
  const f = duration > 0 ? Math.min(1, t / duration) : 1;
  switch (profile) {
    case 'ramp': return Math.max(1, Math.round(users * Math.min(1, f / 0.25)));
    case 'spike': return f > 0.4 && f < 0.6 ? users : Math.max(1, Math.round(users * 0.2));
    case 'peak': return f < 0.25 ? Math.max(1, Math.round(users * (f / 0.25))) : f < 0.75 ? users : Math.max(1, Math.round(users * ((1 - f) / 0.25)));
    default: return rampUpSec > 0 ? Math.min(users, Math.max(1, Math.floor((users * t) / rampUpSec) + 1)) : users;
  }
}

export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/** The phases of a response time, as the engine reports them (web: firstByte and download only). */
export const PERF_PHASES = ['dns', 'tcp', 'tls', 'request', 'firstByte', 'download'];

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

/** min, avg, p50 (median), p75, p90, p95, p99, max and the standard deviation of a list of times (ms). */
export function timeStats(times) {
  const s = [...times].sort((a, b) => a - b);
  const avg = mean(s);
  const stdDev = s.length > 1 ? Math.sqrt(s.reduce((a, v) => a + (v - avg) ** 2, 0) / (s.length - 1)) : 0;
  return { min: s[0] ?? 0, avg, p50: percentile(s, 50), p75: percentile(s, 75), p90: percentile(s, 90), p95: percentile(s, 95), p99: percentile(s, 99), max: s.at(-1) ?? 0, stdDev };
}

/**
 * Apdex (as JMeter's dashboard): satisfied ≤ T, tolerating ≤ F, the rest and every error frustrated;
 * (satisfied + tolerating / 2) / all. T 500 ms and F 1500 ms are JMeter's defaults.
 */
export function apdex(times, errorsCount, T = 500, F = 1500) {
  const all = times.length + errorsCount;
  if (!all) return 1;
  let satisfied = 0;
  let tolerating = 0;
  for (const v of times) { if (v <= T) satisfied += 1; else if (v <= F) tolerating += 1; }
  return (satisfied + tolerating / 2) / all;
}

/** Response-time histogram: [{ from, to, count }] over bucket edges (ms); the last bucket is open (to: null). */
export const HISTOGRAM_EDGES = [0, 50, 100, 200, 300, 500, 750, 1000, 2000, 5000];
export function histogram(times, edges = HISTOGRAM_EDGES) {
  const out = edges.map((from, i) => ({ from, to: edges[i + 1] ?? null, count: 0 }));
  for (const v of times) { let i = edges.length - 1; while (i > 0 && v < edges[i]) i -= 1; out[i].count += 1; }
  return out;
}

/** A pause of a timer (JMeter: Constant, Uniform Random or Gaussian Random Timer). random: () => [0, 1). */
export function timerDelay(timer, random = Math.random) {
  const { mode = 'constant', ms = 0, range = 0 } = timer ?? {};
  const base = Math.max(0, Number(ms) || 0);
  const r = Math.max(0, Number(range) || 0);
  if (mode === 'uniform') return Math.round(base + random() * r);
  if (mode === 'gaussian') {
    // Box–Muller: a standard normal value, scaled by the deviation
    const u = Math.max(1e-12, random());
    const v = random();
    return Math.max(0, Math.round(base + Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * r));
  }
  return base;
}

/** Does `status` match an expected-status rule: '' (any), '2xx', '200', '200,201', '2xx,304'? */
export function statusMatches(status, rule) {
  const parts = String(rule ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) return true;
  return parts.some((p) => (/^\dxx$/.test(p) ? Math.floor(status / 100) === Number(p[0]) : Number(p) === status));
}

/**
 * Hands out the data rows (JMeter: CSV Data Set Config). sharing 'all' (one cursor for all users, the default) or
 * 'user' (each user from the first row); at the end of the file: recycle (from the start again) or stop the user.
 */
export function dataFeeder(rows, { sharing = 'all', recycle = true } = {}) {
  const cursors = new Map();
  let shared = 0;
  return {
    next(user) {
      if (!rows?.length) return { row: null, done: false };
      let i = sharing === 'user' ? cursors.get(user) ?? 0 : shared;
      if (i >= rows.length) {
        if (!recycle) return { row: null, done: true };
        i = 0;
      }
      if (sharing === 'user') cursors.set(user, i + 1); else shared = i + 1;
      return { row: rows[i], done: false };
    },
  };
}

/** The JTL (JMeter results, CSV) columns the sample log exports. */
export const JTL_COLUMNS = ['timeStamp', 'elapsed', 'label', 'responseCode', 'responseMessage', 'threadName', 'dataType', 'success', 'failureMessage', 'bytes', 'sentBytes', 'grpThreads', 'allThreads', 'URL', 'Latency', 'IdleTime', 'Connect'];

/** The sample log as JMeter's CSV JTL (the file JMeter's HTML dashboard generator reads: jmeter -g file.jtl -o dir). */
export function samplesToJtl(samples) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [JTL_COLUMNS.join(',')];
  for (const x of samples ?? []) lines.push([x.at, x.ms, x.label, x.code, x.message, x.thread, 'text', x.ok ? 'true' : 'false', x.failure ?? '', x.bytes ?? 0, x.sent ?? 0, x.users, x.users, x.url ?? '', x.latency ?? 0, 0, x.connect ?? 0].map(cell).join(','));
  return `${lines.join('\n')}\n`;
}

/**
 * Performance test, modelled on a JMeter test plan. opts = { app, collection, folderId, requests, environmentId,
 *   users (threads), durationSec, profile, rampUpSec, loops (iterations per user; 0 = until the duration ends),
 *   timer { mode: constant | uniform | gaussian, ms, range } (pause after each request), throughputPerMin (constant
 *   throughput timer: the requests per minute all users together aim at; 0 = as fast as they can),
 *   data (rows), dataSharing ('all' | 'user'), dataRecycle (true: start again at the end; false: the user stops),
 *   assertions { maxMs (duration assertion), status ('2xx', '200,201' …), maxBytes (size assertion) },
 *   apdexT, apdexF, skipScripts, keepSamples (sample log for the results tree and the JTL, default 50 000),
 *   signal, onTick(stats) }.
 * A sample fails when it cannot be sent, answers 5xx (or not the expected status), breaks an assertion, or (with
 * scripts) fails a test. Returns the last snapshot (see snapshot()).
 */
export async function runPerformance(opts) {
  const { app, collection } = opts;
  const order = runOrder(collection, opts.folderId).filter((r) => !opts.requests || opts.requests.includes(r.id));
  if (!order.length) throw new Error('no requests to run');
  const loops = Math.max(0, Number(opts.loops) || 0);
  const durationSec = Number(opts.durationSec) || (loops ? 3600 : 30);
  const started = Date.now();
  const end = started + durationSec * 1000;
  const keep = opts.keepSamples ?? 50000;
  const assertions = opts.assertions ?? {};
  const feeder = dataFeeder(opts.data, { sharing: opts.dataSharing ?? 'all', recycle: opts.dataRecycle !== false });
  // constant throughput timer: each user waits so that all of them together send about throughputPerMin per minute
  const pacingMs = opts.throughputPerMin > 0 ? (60000 / opts.throughputPerMin) * Math.max(1, opts.users) : 0;
  const seconds = [];
  const okTimes = [];
  const allTimes = [];
  const statuses = new Map();
  const errorMessages = new Map();
  const phaseTimes = Object.fromEntries(PERF_PHASES.map((p) => [p, []]));
  const latencies = [];
  const connects = [];
  const samples = [];
  const perRequest = new Map(order.map((r) => [r.id, { id: r.id, name: r.name, method: r.request?.method ?? 'GET', count: 0, errors: 0, times: [], bytes: 0, sent: 0 }]));
  let active = 0;
  let total = 0;
  let errors = 0;
  let timeouts = 0;
  let assertionFailures = 0;
  let bytesIn = 0;
  let bytesOut = 0;
  let finishedUsers = 0;
  const bucket = () => {
    const t = Math.floor((Date.now() - started) / 1000);
    while (seconds.length <= t) seconds.push({ t: seconds.length, users: 0, requests: 0, errors: 0, bytes: 0, times: [], codes: {} });
    return seconds[t];
  };
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  const target = () => usersAt(opts.profile, opts.users, durationSec, (Date.now() - started) / 1000, Number(opts.rampUpSec) || 0);

  const vu = async (n) => {
    let it = 0;
    while (Date.now() < end && !opts.signal?.aborted && (!loops || it < loops)) {
      if (n >= target()) { await sleep(100, opts.signal); continue; }
      const { row, done } = feeder.next(n);
      if (done) break;
      for (const item of order) {
        if (Date.now() >= end || opts.signal?.aborted) break;
        const t0 = Date.now();
        const result = await executeRequest(item, {
          workspace: app.workspace, collection, settings: app.settings(), sandbox: app.sandbox, environmentId: opts.environmentId ?? null,
          iterationData: row, iteration: it, iterationCount: loops, local: {}, skipScripts: opts.skipScripts !== false,
          network: app.services.networkOptions(item),
          // the data row's columns are {{variables}} (data scope) and pm.iterationData
          scopes: scopesFor(app.workspace, { collection, environmentId: opts.environmentId ?? null, iterationData: row }),
        });
        if (opts.signal?.aborted && !result.response) break;
        const res = result.response;
        const b = bucket();
        const ms = Math.round(res ? res.time : Date.now() - t0);
        const status = res?.status ?? 0;
        const size = res?.size ? (res.size.encoded || res.size.body || 0) + (res.size.headers || 0) : 0;
        const sent = res?.request?.bodySize ?? 0;
        const stat = perRequest.get(item.id);
        // why the sample failed: the first reason wins
        const failedTest = result.tests.find((x) => !x.passed && !x.skipped);
        let failure = null;
        let byAssertion = false;
        if (result.error) failure = String(result.error.message ?? result.error.code ?? result.error);
        else if (assertions.status && !statusMatches(status, assertions.status)) { failure = `Response code ${status} is not ${assertions.status}`; byAssertion = true; }
        else if (!assertions.status && status >= 500) failure = `HTTP ${status} ${res?.statusText ?? ''}`.trim();
        else if (assertions.maxMs > 0 && ms > assertions.maxMs) { failure = `Duration ${ms} ms > ${assertions.maxMs} ms`; byAssertion = true; }
        else if (assertions.maxBytes > 0 && size > assertions.maxBytes) { failure = `Size ${size} B > ${assertions.maxBytes} B`; byAssertion = true; }
        else if (failedTest) failure = `Test failed: ${failedTest.name}`;
        if (byAssertion) assertionFailures += 1;
        total += 1;
        b.requests += 1;
        b.bytes += size;
        stat.count += 1;
        stat.bytes += size;
        stat.sent += sent;
        bytesIn += size;
        bytesOut += sent;
        const code = result.error ? (result.error.code ?? 'error') : String(status);
        count(statuses, result.error ? 'error' : String(status));
        b.codes[code] = (b.codes[code] ?? 0) + 1;
        if (result.error?.code === 'ETIMEDOUT') timeouts += 1;
        allTimes.push(ms);
        b.times.push(ms);
        stat.times.push(ms);
        if (failure) { b.errors += 1; errors += 1; stat.errors += 1; count(errorMessages, failure); } else okTimes.push(ms);
        const tm = res?.timings;
        if (tm) {
          for (const p of PERF_PHASES) if (Number.isFinite(tm[p])) phaseTimes[p].push(tm[p]);
          // JMeter's Latency: until the first byte; Connect: DNS + TCP + TLS
          latencies.push((tm.dns ?? 0) + (tm.tcp ?? 0) + (tm.tls ?? 0) + (tm.request ?? 0) + (tm.firstByte ?? 0));
          connects.push((tm.dns ?? 0) + (tm.tcp ?? 0) + (tm.tls ?? 0));
        }
        if (samples.length < keep) {
          samples.push({ at: t0, ms, label: item.name, method: item.request?.method ?? 'GET', url: result.resolved?.url ?? '', code, message: result.error ? String(result.error.message ?? '') : res?.statusText ?? '', thread: `User 1-${n + 1}`, ok: !failure, failure, bytes: size, sent, users: active, latency: latencies.at(-1) ?? 0, connect: connects.at(-1) ?? 0 });
        }
        // timers: the pause after the sample, and the pacing of the constant throughput timer
        let wait = timerDelay(opts.timer);
        if (pacingMs) wait = Math.max(wait, pacingMs - (Date.now() - t0));
        if (wait > 0) await sleep(wait, opts.signal);
      }
      it += 1;
    }
  };

  const snapshot = () => {
    const elapsed = (Date.now() - started) / 1000;
    const all = timeStats(allTimes);
    const full = seconds.length > 1 ? seconds.slice(0, -1) : seconds;
    return {
      elapsed, active, finishedUsers, total, errors, ok: total - errors, errorRate: total ? errors / total : 0, successRate: total ? (total - errors) / total : 0,
      timeouts, assertionFailures, throughput: total / Math.max(1, elapsed),
      ...all,
      okTimes: timeStats(okTimes),
      apdex: apdex(okTimes, errors, opts.apdexT || 500, opts.apdexF || 1500), apdexT: opts.apdexT || 500, apdexF: opts.apdexF || 1500,
      latency: timeStats(latencies), connect: timeStats(connects),
      histogram: histogram(allTimes),
      bytesIn, bytesOut, receivedKBps: bytesIn / 1024 / Math.max(1, elapsed), sentKBps: bytesOut / 1024 / Math.max(1, elapsed), avgBytes: total ? bytesIn / total : 0,
      peakThroughput: Math.max(0, ...full.map((x) => x.requests)), peakUsers: Math.max(0, ...seconds.map((x) => x.users)),
      phases: Object.fromEntries(PERF_PHASES.map((p) => [p, mean(phaseTimes[p])])),
      statuses: Object.fromEntries([...statuses].sort((a, b) => b[1] - a[1])),
      errorsTop: [...errorMessages].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([message, n]) => ({ message, count: n })),
      seconds: seconds.map((s) => { const st = timeStats(s.times); return { t: s.t, users: s.users, requests: s.requests, errors: s.errors, bytes: s.bytes, codes: s.codes, avg: st.avg, p50: st.p50, p90: st.p90, p95: st.p95, p99: st.p99, max: st.max }; }),
      requests: [...perRequest.values()].map((r) => ({ id: r.id, name: r.name, method: r.method, count: r.count, errors: r.errors, errorRate: r.count ? r.errors / r.count : 0, throughput: r.count / Math.max(1, elapsed), bytes: r.bytes, avgBytes: r.count ? r.bytes / r.count : 0, receivedKBps: r.bytes / 1024 / Math.max(1, elapsed), sentKBps: r.sent / 1024 / Math.max(1, elapsed), ...timeStats(r.times) })),
      samplesKept: samples.length,
    };
  };
  const ticker = setInterval(() => {
    const b = bucket();
    b.users = Math.min(opts.users, active, target());
    opts.onTick?.(snapshot());
  }, 500);
  const workers = new Set();
  try {
    for (let n = 0; n < opts.users; n += 1) { active += 1; const p = vu(n).finally(() => { active -= 1; finishedUsers += 1; workers.delete(p); }); workers.add(p); }
    await Promise.all([...workers]);
  } finally { clearInterval(ticker); }
  bucket().users ||= 0;
  return { started, duration: Date.now() - started, ...snapshot(), samples };
}

/** Pass criteria of a performance test: each set limit (a number; blank or null = not checked). */
export const PERF_THRESHOLDS = [
  { key: 'avgMs', metric: 'avg', op: '<=', unit: 'ms' },
  { key: 'p90Ms', metric: 'p90', op: '<=', unit: 'ms' },
  { key: 'p95Ms', metric: 'p95', op: '<=', unit: 'ms' },
  { key: 'p99Ms', metric: 'p99', op: '<=', unit: 'ms' },
  { key: 'errorRatePct', metric: 'errorRate', op: '<=', unit: '%', scale: 100 },
  { key: 'maxMs', metric: 'max', op: '<=', unit: 'ms' },
  { key: 'minThroughput', metric: 'throughput', op: '>=', unit: 'req/s' },
  { key: 'minApdex', metric: 'apdex', op: '>=', unit: '' },
];

/** thresholds { avgMs, p95Ms, … } + stats → [{ key, metric, op, limit, value, unit, passed }] (only the set ones). */
export function evaluateThresholds(stats, thresholds = {}) {
  const out = [];
  for (const d of PERF_THRESHOLDS) {
    const raw = thresholds?.[d.key];
    if (raw === '' || raw == null || !Number.isFinite(Number(raw))) continue;
    const limit = Number(raw);
    const value = (stats?.[d.metric] ?? 0) * (d.scale ?? 1);
    out.push({ key: d.key, metric: d.metric, op: d.op, unit: d.unit, limit, value, passed: d.op === '<=' ? value <= limit : value >= limit });
  }
  return out;
}

/** The change from a previous run, per headline metric: { metric: { before, after, delta, better } }. */
export function compareRuns(before, after) {
  const out = {};
  for (const [metric, lowerIsBetter] of [['avg', true], ['p50', true], ['p90', true], ['p95', true], ['p99', true], ['max', true], ['stdDev', true], ['throughput', false], ['errorRate', true], ['apdex', false]]) {
    if (before?.[metric] == null || after?.[metric] == null) continue;
    const delta = after[metric] - before[metric];
    out[metric] = { before: before[metric], after: after[metric], delta, better: delta === 0 ? null : lowerIsBetter ? delta < 0 : delta > 0 };
  }
  return out;
}
