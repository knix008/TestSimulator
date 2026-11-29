// The Collection Runner: runs the requests of a collection or folder in order (or the chosen ones), for a number of
// iterations, each with one row of a data file (CSV / JSON) as data variables, with a delay between requests;
// pm.execution.setNextRequest() jumps (by name or id; null stops), skipRequest skips. Variables changed by the
// scripts stay (Keep variable values) or are put back at the end. Also Postman's performance test: virtual users
// running the requests in a loop for a duration (fixed, ramp up, spike, peak), with response times, throughput and
// errors per second.
import { allRequests, findItem, isRequest } from '../workspace/model.js';
import { executeRequest, scopesFor } from './execute.js';

/** CSV (header row, RFC 4180 quotes) or JSON (array of objects) → rows. */
export function parseDataFile(text, name = '') {
  const src = String(text ?? '').replace(/^﻿/, '');
  if (/\.json$/i.test(name) || /^\s*[[{]/.test(src)) {
    const data = JSON.parse(src);
    if (!Array.isArray(data)) throw new Error('JSON data must be an array of objects');
    return data.map((row) => (row && typeof row === 'object' ? row : { value: row }));
  }
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => x !== ''));
  if (!clean.length) return [];
  const [head, ...body] = clean;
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

/** The load of a performance test at second `t` (virtual users). */
export function usersAt(profile, users, duration, t) {
  const f = duration > 0 ? Math.min(1, t / duration) : 1;
  switch (profile) {
    case 'ramp': return Math.max(1, Math.round(users * Math.min(1, f / 0.25)));
    case 'spike': return f > 0.4 && f < 0.6 ? users : Math.max(1, Math.round(users * 0.2));
    case 'peak': return f < 0.25 ? Math.max(1, Math.round(users * (f / 0.25))) : f < 0.75 ? users : Math.max(1, Math.round(users * ((1 - f) / 0.25)));
    default: return users;
  }
}

export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/**
 * Performance test. opts = { app, collection, folderId, requests, environmentId, users, durationSec, profile, data,
 * skipScripts, signal, onTick(stats) }. Returns { seconds: [{ t, users, requests, errors, avg, p90 }], totals }.
 */
export async function runPerformance(opts) {
  const { app, collection } = opts;
  const order = runOrder(collection, opts.folderId).filter((r) => !opts.requests || opts.requests.includes(r.id));
  if (!order.length) throw new Error('no requests to run');
  const started = Date.now();
  const end = started + opts.durationSec * 1000;
  const seconds = [];
  const times = [];
  const perRequest = new Map(order.map((r) => [r.id, { name: r.name, count: 0, errors: 0, times: [] }]));
  let active = 0;
  let total = 0;
  let errors = 0;
  const bucket = () => { const t = Math.floor((Date.now() - started) / 1000); while (seconds.length <= t) seconds.push({ t: seconds.length, users: 0, requests: 0, errors: 0, times: [] }); return seconds[t]; };
  const workers = new Set();
  const vu = async (n) => {
    let it = 0;
    while (Date.now() < end && !opts.signal?.aborted) {
      const target = usersAt(opts.profile, opts.users, opts.durationSec, (Date.now() - started) / 1000);
      if (n >= target) { await sleep(200, opts.signal); continue; }
      for (const item of order) {
        if (Date.now() >= end || opts.signal?.aborted) break;
        const result = await executeRequest(item, {
          workspace: app.workspace, collection, settings: app.settings(), sandbox: app.sandbox, environmentId: opts.environmentId ?? null,
          iterationData: opts.data?.length ? opts.data[(n + it) % opts.data.length] : null, iteration: it, iterationCount: 0, local: {}, skipScripts: opts.skipScripts !== false,
          network: app.services.networkOptions(item),
          scopes: scopesFor(app.workspace, { collection, environmentId: opts.environmentId ?? null }),
        });
        const b = bucket();
        const ms = result.response ? result.response.time : 0;
        b.requests += 1;
        total += 1;
        const stat = perRequest.get(item.id);
        stat.count += 1;
        const bad = Boolean(result.error) || (result.response?.status ?? 0) >= 500 || result.tests.some((x) => !x.passed && !x.skipped);
        if (bad) { b.errors += 1; errors += 1; stat.errors += 1; }
        if (ms) { b.times.push(ms); times.push(ms); stat.times.push(ms); }
      }
      it += 1;
    }
  };
  const ticker = setInterval(() => {
    const b = bucket();
    b.users = Math.min(opts.users, usersAt(opts.profile, opts.users, opts.durationSec, (Date.now() - started) / 1000));
    opts.onTick?.(snapshot());
  }, 500);
  const snapshot = () => {
    const sorted = [...times].sort((a, b) => a - b);
    return {
      elapsed: (Date.now() - started) / 1000, active, total, errors, errorRate: total ? errors / total : 0,
      avg: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0, min: sorted[0] ?? 0, max: sorted.at(-1) ?? 0, p50: percentile(sorted, 50), p90: percentile(sorted, 90), p95: percentile(sorted, 95), p99: percentile(sorted, 99),
      throughput: total / Math.max(1, (Date.now() - started) / 1000),
      seconds: seconds.map((s) => ({ t: s.t, users: s.users, requests: s.requests, errors: s.errors, avg: s.times.length ? s.times.reduce((a, b) => a + b, 0) / s.times.length : 0, p90: percentile([...s.times].sort((a, b) => a - b), 90) })),
      requests: [...perRequest.values()].map((r) => { const s = [...r.times].sort((a, b) => a - b); return { name: r.name, count: r.count, errors: r.errors, avg: s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0, p90: percentile(s, 90), min: s[0] ?? 0, max: s.at(-1) ?? 0 }; }),
    };
  };
  try {
    for (let n = 0; n < opts.users; n += 1) { active += 1; const p = vu(n).finally(() => { active -= 1; workers.delete(p); }); workers.add(p); }
    await Promise.all([...workers]);
  } finally { clearInterval(ticker); }
  return { started, duration: Date.now() - started, ...snapshot() };
}
