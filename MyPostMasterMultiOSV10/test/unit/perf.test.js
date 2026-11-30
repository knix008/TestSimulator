// The performance test (JMeter style): statistics (percentiles, standard deviation, Apdex, histogram), the thread group
// (ramp-up, loop count), timers (constant, uniform, Gaussian, constant throughput), the CSV data set (delimiter,
// variable names, sharing, end of file), assertions, pass criteria, the comparison with the last run, the JTL and the
// HTML / CSV reports — and the performance samples (presets, sample data, answers from their mock servers).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServers, stopServers } from '../servers/run.mjs';
import { memoryStore, createStore } from '../../src/domain/store.js';
import { createWorkspace } from '../../src/workspace/workspace.js';
import { newCollection, newRequest, insertItem, setScript } from '../../src/workspace/model.js';
import {
  parseDataFile, usersAt, timeStats, apdex, histogram, timerDelay, statusMatches, dataFeeder, samplesToJtl, JTL_COLUMNS,
  evaluateThresholds, compareRuns, runPerformance, PERF_THRESHOLDS,
} from '../../src/runner/runner.js';
import { perfReportCsv, perfReportHtml } from '../../src/runner/perfreport.js';
import { runScript } from '../../src/runtime/sandbox/core.js';
import { matchMock } from '../../src/domain/mock.js';
import { SAMPLE_COLLECTIONS } from '../../src/domain/samples.js';
import { defaultSettings } from '../../src/domain/settings.js';

let urls;
before(async () => { ({ urls } = await startServers({ only: ['http'] })); });
after(async () => { await stopServers(); });

const sandbox = { run: (p) => runScript(p) };
const settings = () => ({ ...defaultSettings('en'), requestTimeout: 10000 });
async function fresh() {
  const workspace = createWorkspace({ store: createStore(memoryStore()) });
  await workspace.loadWorkspaces();
  await workspace.open(workspace.state.workspaces[0].id);
  return workspace;
}
const appOf = (workspace) => ({ workspace, settings, sandbox, services: { networkOptions: () => ({}) }, logConsole: () => {} });
function collectionWith(workspace, requests) {
  const c = newCollection('Perf');
  c.variable = [{ key: 'base', value: urls.http }];
  for (const r of requests) {
    const item = newRequest({ name: r.name, method: r.method ?? 'GET', url: r.url });
    if (r.test) setScript(item, 'test', r.test);
    insertItem(c, item);
  }
  workspace.addCollection(c);
  return c;
}
/** A seeded random: the same numbers every run. */
const seeded = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

test('CSV data set: delimiter (auto and set), variable names, ignore first line, quotes; JSON arrays', () => {
  assert.deepEqual(parseDataFile('a;b\n1;"x;y"\n2;z', 'd.csv'), [{ a: '1', b: 'x;y' }, { a: '2', b: 'z' }]);
  assert.deepEqual(parseDataFile('1\t2\n3\t4', 'd.tsv', { variableNames: 'p,q' }), [{ p: '1', q: '2' }, { p: '3', q: '4' }]);
  assert.deepEqual(parseDataFile('h1,h2\n1,2', 'd.csv', { variableNames: 'p, q', ignoreFirstLine: true }), [{ p: '1', q: '2' }]);
  assert.deepEqual(parseDataFile('x|y\n1|2', 'd.csv', { delimiter: '|' }), [{ x: '1', y: '2' }]);
  assert.deepEqual(parseDataFile('x\ty\n1\t2', 'd.csv', { delimiter: '\\t' }), [{ x: '1', y: '2' }]);
  assert.deepEqual(parseDataFile('id,name\r\n1,"a ""q"""\r\n', 'd.csv'), [{ id: '1', name: 'a "q"' }]);
  assert.deepEqual(parseDataFile('[{"n":1},{"n":2}]', 'd.json'), [{ n: 1 }, { n: 2 }]);
});

test('data feeder: shared cursor, per-user cursors, recycle at the end, or stop the user', () => {
  const rows = [{ n: 1 }, { n: 2 }, { n: 3 }];
  const all = dataFeeder(rows, { sharing: 'all', recycle: true });
  assert.deepEqual([0, 1, 0, 1, 0].map((u) => all.next(u).row.n), [1, 2, 3, 1, 2]);
  const per = dataFeeder(rows, { sharing: 'user', recycle: true });
  assert.deepEqual([per.next(0).row.n, per.next(1).row.n, per.next(0).row.n, per.next(1).row.n], [1, 1, 2, 2]);
  const stop = dataFeeder(rows, { sharing: 'all', recycle: false });
  assert.deepEqual([stop.next(0), stop.next(1), stop.next(0)].map((x) => x.row.n), [1, 2, 3]);
  assert.deepEqual(stop.next(1), { row: null, done: true });
  assert.deepEqual(dataFeeder([], {}).next(0), { row: null, done: false });
});

test('statistics: percentiles, median, standard deviation, Apdex (T, F, errors), histogram buckets', () => {
  const s = timeStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  assert.equal(s.min, 10); assert.equal(s.max, 100); assert.equal(s.avg, 55);
  assert.equal(s.p50, 50); assert.equal(s.p90, 90); assert.equal(s.p95, 100); assert.equal(s.p99, 100);
  assert.ok(Math.abs(s.stdDev - 30.2765) < 0.001, `stdDev ${s.stdDev}`);
  assert.deepEqual(timeStats([]), { min: 0, avg: 0, p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, max: 0, stdDev: 0 });
  // 2 satisfied (≤ 500), 1 tolerating (≤ 1500), 1 frustrated, 1 error → (2 + 0.5) / 5
  assert.equal(apdex([100, 400, 1000, 3000], 1, 500, 1500), 0.5);
  assert.equal(apdex([], 0), 1);
  const hist = histogram([10, 60, 60, 450, 6000]);
  assert.equal(hist.find((b) => b.from === 0).count, 1);
  assert.equal(hist.find((b) => b.from === 50).count, 2);
  assert.equal(hist.find((b) => b.from === 300).count, 1);
  assert.equal(hist.at(-1).count, 1);
  assert.equal(hist.at(-1).to, null);
});

test('thread group and timers: ramp-up, profiles, constant / uniform / Gaussian delays', () => {
  assert.equal(usersAt('fixed', 10, 60, 0, 10), 1);
  assert.equal(usersAt('fixed', 10, 60, 5, 10), 6);
  assert.equal(usersAt('fixed', 10, 60, 10, 10), 10);
  assert.equal(usersAt('fixed', 10, 60, 0, 0), 10);
  assert.equal(timerDelay({ mode: 'constant', ms: 300 }), 300);
  assert.equal(timerDelay(null), 0);
  const r = seeded();
  const uniform = Array.from({ length: 200 }, () => timerDelay({ mode: 'uniform', ms: 100, range: 50 }, r));
  assert.ok(uniform.every((x) => x >= 100 && x <= 150));
  assert.ok(new Set(uniform).size > 20, 'uniform delays vary');
  const gauss = Array.from({ length: 2000 }, () => timerDelay({ mode: 'gaussian', ms: 200, range: 30 }, r));
  const mean = gauss.reduce((a, b) => a + b, 0) / gauss.length;
  assert.ok(Math.abs(mean - 200) < 5, `gaussian mean ${mean}`);
  assert.ok(gauss.every((x) => x >= 0));
});

test('assertion rules for the response code', () => {
  assert.ok(statusMatches(204, '2xx'));
  assert.ok(!statusMatches(404, '2xx'));
  assert.ok(statusMatches(304, '2xx,304'));
  assert.ok(statusMatches(201, '200, 201'));
  assert.ok(statusMatches(500, ''));
});

test('pass criteria and the comparison with the last run', () => {
  const stats = { avg: 120, p90: 200, p95: 250, p99: 400, max: 900, errorRate: 0.02, throughput: 35, apdex: 0.82 };
  const checks = evaluateThresholds(stats, { avgMs: 150, p95Ms: 200, errorRatePct: 5, minThroughput: 40, minApdex: 0.8, p99Ms: '' });
  const byKey = Object.fromEntries(checks.map((c) => [c.key, c]));
  assert.deepEqual(Object.keys(byKey).sort(), ['avgMs', 'errorRatePct', 'minApdex', 'minThroughput', 'p95Ms']);
  assert.equal(byKey.avgMs.passed, true);
  assert.equal(byKey.p95Ms.passed, false);
  assert.equal(byKey.errorRatePct.value, 2);
  assert.equal(byKey.errorRatePct.passed, true);
  assert.equal(byKey.minThroughput.passed, false);
  assert.equal(byKey.minApdex.passed, true);
  assert.equal(PERF_THRESHOLDS.length, 8);
  const cmp = compareRuns({ avg: 100, p95: 300, throughput: 30, errorRate: 0.01, apdex: 0.9 }, { avg: 80, p95: 350, throughput: 40, errorRate: 0.01, apdex: 0.8 });
  assert.equal(cmp.avg.better, true);
  assert.equal(cmp.p95.better, false);
  assert.equal(cmp.throughput.better, true);
  assert.equal(cmp.errorRate.better, null);
  assert.equal(cmp.apdex.better, false);
});

test('runPerformance against a real server: loops, CSV rows as variables, timers, assertions, sample log and JTL', async () => {
  const ws = await fresh();
  const c = collectionWith(ws, [
    { name: 'Echo row', url: '{{base}}/get?user={{user}}' },
    { name: 'Not found', url: '{{base}}/status/404' },
  ]);
  const data = parseDataFile('user\nann\nbob\ncy\n', 'u.csv');
  const r = await runPerformance({ app: appOf(ws), collection: c, users: 2, loops: 2, durationSec: 20, timer: { mode: 'constant', ms: 20 }, data, dataSharing: 'all', dataRecycle: true, assertions: { status: '2xx', maxMs: 5000 } });
  // 2 users × 2 loops × 2 requests
  assert.equal(r.total, 8);
  assert.equal(r.errors, 4, 'the 404s break the 2xx assertion');
  assert.equal(r.assertionFailures, 4);
  assert.equal(r.statuses['200'], 4);
  assert.equal(r.statuses['404'], 4);
  assert.equal(r.errorsTop[0].message, 'Response code 404 is not 2xx');
  assert.equal(r.successRate, 0.5);
  assert.ok(r.bytesIn > 0 && r.receivedKBps > 0 && r.avgBytes > 0);
  assert.ok(r.stdDev >= 0 && r.p50 > 0 && r.p75 >= r.p50);
  assert.equal(r.samples.length, 8);
  const users = r.samples.filter((x) => x.label === 'Echo row').map((x) => new URL(x.url).searchParams.get('user')).sort();
  assert.deepEqual(users, ['ann', 'ann', 'bob', 'cy'], 'one shared cursor, recycled after the third row');
  assert.ok(r.samples.every((x) => /^User 1-\d$/.test(x.thread)));
  assert.equal(r.requests.length, 2);
  assert.equal(r.requests.find((x) => x.name === 'Not found').errorRate, 1);
  assert.ok(r.histogram.reduce((a, b) => a + b.count, 0) === 8);
  const jtl = samplesToJtl(r.samples).trim().split('\n');
  assert.equal(jtl[0], JTL_COLUMNS.join(','));
  assert.equal(jtl.length, 9);
  const cols = jtl[1].split(',');
  assert.match(cols[0], /^\d{13}$/, 'timeStamp in ms');
  assert.ok(['true', 'false'].includes(cols[JTL_COLUMNS.indexOf('success')]));
});

test('runPerformance: the duration assertion, stop the user at the end of the data, a duration-bound run', async () => {
  const ws = await fresh();
  const c = collectionWith(ws, [{ name: 'Slow', url: '{{base}}/delay/0.15?u={{u}}' }]);
  const slow = await runPerformance({ app: appOf(ws), collection: c, users: 3, loops: 5, durationSec: 30, data: [{ u: 'a' }, { u: 'b' }], dataSharing: 'all', dataRecycle: false, assertions: { maxMs: 50 } });
  assert.equal(slow.total, 2, 'two rows, then every user stops');
  assert.equal(slow.errors, 2);
  assert.match(slow.errorsTop[0].message, /^Duration \d+ ms > 50 ms$/);
  const timed = await runPerformance({ app: appOf(ws), collection: collectionWith(ws, [{ name: 'Fast', url: '{{base}}/get' }]), users: 2, durationSec: 2, rampUpSec: 1, profile: 'fixed' });
  assert.ok(timed.elapsed >= 1.9 && timed.elapsed < 5, `elapsed ${timed.elapsed}`);
  assert.ok(timed.total > 4 && timed.peakThroughput > 0 && timed.peakUsers >= 1);
  assert.ok(timed.seconds.length >= 2 && timed.seconds.every((x) => x.codes && 'p95' in x));
  assert.equal(timed.apdex, 1);
});

test('constant throughput timer paces the users', async () => {
  const ws = await fresh();
  const c = collectionWith(ws, [{ name: 'Paced', url: '{{base}}/get' }]);
  const r = await runPerformance({ app: appOf(ws), collection: c, users: 2, durationSec: 3, throughputPerMin: 120 });
  // 120 per minute = 2 per second for both users together: about 6 in 3 s
  assert.ok(r.total >= 4 && r.total <= 9, `total ${r.total}`);
});

test('reports: CSV (aggregate per request + TOTAL, then per second) and the HTML dashboard', async () => {
  const ws = await fresh();
  const c = collectionWith(ws, [{ name: 'A', url: '{{base}}/get' }, { name: 'B', url: '{{base}}/status/500' }]);
  const stats = await runPerformance({ app: appOf(ws), collection: c, users: 1, loops: 3, durationSec: 20 });
  const tt = (key, p) => (p ? `${key}${JSON.stringify(p)}` : key);
  const run = { name: 'Perf <test>', at: Date.now(), lang: 'en', config: { users: 1, durationSec: 20, loops: 3, profile: 'fixed', timer: { mode: 'gaussian', ms: 100, range: 20 }, assertions: { status: '', maxMs: 0 } }, stats, checks: evaluateThresholds(stats, { errorRatePct: 10 }), compare: compareRuns({ avg: 1, p95: 1, throughput: 1, errorRate: 0, apdex: 1 }, stats) };
  const csv = perfReportCsv(run).split('\r\n');
  assert.match(csv[0], /^label,method,samples,errors,error_rate,throughput_per_s,/);
  assert.ok(csv.some((l) => l.startsWith('A,GET,3,0,')));
  assert.ok(csv.some((l) => l.startsWith('B,GET,3,3,1.0000')));
  assert.ok(csv.some((l) => l.startsWith('TOTAL,,6,3,0.5000')));
  assert.ok(csv.includes('second,active_users,samples,errors,kb,avg_ms,median_ms,p90_ms,p95_ms,p99_ms,max_ms'));
  const html = perfReportHtml(run, tt);
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes('Perf &lt;test&gt;'), 'names are escaped');
  for (const part of ['perf.view.report', 'perf.view.aggregate', 'perf.chart.time', 'perf.chart.tps', 'perf.chart.threads', 'perf.chart.histogram', 'perf.criteria', 'perf.compare', 'perf.statuses', 'perf.errors', 'Apdex', '<svg']) assert.ok(html.includes(part), `report has ${part}`);
  assert.ok(html.includes('class="verdict fail"'), 'error rate 50 % fails the 10 % criterion');
});

test('performance samples: presets like JMeter test plans, their CSV data, and answers from their mock examples', () => {
  const byId = Object.fromEntries(SAMPLE_COLLECTIONS.map((s) => [s.id, s.collection]));
  for (const id of ['tests', 'httpbin', 'data', 'perfQuick', 'perfShop', 'perfLogin']) assert.ok(byId[id], `sample ${id}`);
  assert.ok(SAMPLE_COLLECTIONS.length >= 10);
  const shop = byId.perfShop;
  assert.equal(shop.mypm.perfPreset.useMock, true);
  assert.equal(shop.mypm.perfPreset.timerMode, 'gaussian');
  const rows = parseDataFile(shop.mypm.sampleData.text, shop.mypm.sampleData.name);
  assert.deepEqual(Object.keys(rows[0]), ['productId', 'quantity', 'coupon']);
  assert.equal(rows.length, 6);
  // every shop request has an example the mock answers with
  for (const [method, url] of [['GET', '/health'], ['GET', '/products'], ['GET', '/products/104'], ['POST', '/cart'], ['POST', '/orders']]) {
    const hit = matchMock(shop, { method, url, headers: [], body: '' });
    assert.ok(hit && hit.ex.code < 300, `${method} ${url}`);
  }
  const login = byId.perfLogin;
  assert.equal(login.mypm.perfPreset.dataEof, 'stop');
  assert.equal(login.mypm.perfPreset.loops, 2);
  assert.equal(matchMock(login, { method: 'POST', url: '/login', headers: [['x-mock-response-code', '401']], body: '' }).ex.code, 401);
  assert.equal(matchMock(login, { method: 'POST', url: '/login', headers: [['x-mock-response-code', '200']], body: '' }).ex.code, 200);
  assert.ok(login.item[0].event.some((e) => e.listen === 'prerequest' && e.script.exec.join('').includes('x-mock-response-code')));
  const logins = parseDataFile(login.mypm.sampleData.text, 'logins.csv');
  assert.equal(logins.filter((r) => r.expect === '401').length, 1);
  assert.ok(byId.perfQuick.mypm.perfPreset.thresholds.p95Ms > 0);
  const data = parseDataFile(byId.data.mypm.sampleData.text, 'posts.csv');
  assert.equal(data[1].title, 'A title, with a comma');
});
