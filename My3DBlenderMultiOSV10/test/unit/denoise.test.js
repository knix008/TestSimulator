// The neural denoiser, against the numbers of the reference library on the same noisy picture (denoise.data.js), and what is built around it.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Arena, Engine, autoExposure, buildNet, denoiseNow, denoiseRuns, denoiseSpeed, denoiseTask, parseWeights, tilesFor, weightsFile } from '../../src/core/denoise.js';
import { createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { createNode } from '../../src/core/nodes.js';
import { denoiseSettings, settleDenoise, wantsDenoiser } from '../../src/core/nodes-denoise.js';
import { ANSWERS, SPOTS } from './denoise.data.js';

const FOLDER = new URL('../../public/denoise/', import.meta.url);
const nets = new Map();
const netOf = (file) => { if (!nets.has(file)) nets.set(file, buildNet(parseWeights(readFileSync(new URL(file, FOLDER))))); return nets.get(file); };
const arena = new Arena();
const engines = (quality, memory = arena) => (kind) => new Engine(netOf(weightsFile(kind, quality)), memory);
const denoise = (request, quality = 'BALANCED', options = {}, memory = arena) => denoiseNow(request, engines(quality, memory), options);

/** A ball on a chequered floor, with strong seeded noise on the colour and some on the helper passes. */
function picture(W = 72, H = 56) {
  let s = 7; const rand = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; };
  const make = () => ({ width: W, height: H, data: new Float32Array(W * H * 4).fill(1) });
  const [color, albedo, normal, clean] = [make(), make(), make(), make()];
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 4) {
    const [u, v] = [(x - W / 2) / 20, (y - H / 2) / 20];
    const ball = u * u + v * v < 1;
    const n = ball ? [u, -v, Math.sqrt(1 - u * u - v * v)] : [0, 1, 0];
    const a = ball ? [0.75, 0.25, 0.125] : (x >> 3) + (y >> 3) & 1 ? [0.75, 0.75, 0.75] : [0.25, 0.25, 0.375];
    const light = ball ? 0.1 + 3 * Math.max(0, n[0] * 0.5 + n[1] * 0.5 + n[2] * 0.7) : 0.5 + y / H;
    const noise = rand() ** 2 * 3;
    for (let c = 0; c < 3; c++) { color.data[p + c] = a[c] * light * noise; clean.data[p + c] = a[c] * light; albedo.data[p + c] = a[c] * (0.8 + rand() * 0.4); normal.data[p + c] = Math.max(-1, Math.min(1, n[c] + (rand() - 0.5) * 0.2)); }
    color.data[p + 3] = x / W;
  }
  return { color, albedo, normal, clean };
}

const far = (a, b) => { let [s, r] = [0, 0]; for (let i = 0; i < a.data.length; i++) if (i % 4 < 3) { s += (a.data[i] - b.data[i]) ** 2; r += b.data[i] ** 2; } return Math.sqrt(s / r); };
const agrees = (image, name, within = 2e-5) => {
  let [s, r] = [0, 0];
  SPOTS.forEach((p, i) => { for (let c = 0; c < 3; c++) { s += (image.data[p * 4 + c] - ANSWERS[name][i * 3 + c]) ** 2; r += ANSWERS[name][i * 3 + c] ** 2; } });
  const error = Math.sqrt(s / r);
  assert.ok(error < within, `${name}: relative error ${error}`);
};
const { color, albedo, normal, clean } = picture();
const QUALITY = { high: 'HIGH', bal: 'BALANCED', fast: 'FAST' };

describe('neural denoiser', () => {
  test('every bundled set of weights is read, and none is missing', () => {
    const files = readdirSync(FOLDER).filter((f) => f.endsWith('.tza'));
    for (const light of ['hdr', 'ldr']) for (const helpers of ['', '_alb', '_alb_nrm', '_calb_cnrm']) for (const q of Object.values(QUALITY)) assert.ok(files.includes(weightsFile(light + helpers, q)));
    assert.ok(files.includes(weightsFile('alb', 'HIGH')) && files.includes(weightsFile('nrm', 'HIGH')));
    for (const file of files) assert.ok(netOf(file).reach > 0, file);
    assert.match(readFileSync(new URL('LICENSE.txt', FOLDER), 'utf8'), /Apache License/);
  });
  test('colour alone and with helper passes gives the reference library\'s answer, at each quality', () => {
    for (const [name, request] of [['hdr', { color }], ['hdr_alb', { color, albedo }], ['hdr_alb_nrm', { color, albedo, normal }], ['hdr_calb_cnrm', { color, albedo, normal, clean: true }]]) {
      for (const [q, quality] of Object.entries(QUALITY)) if (ANSWERS[`${name}_${q}`]) agrees(denoise(request, quality), `${name}_${q}`);
    }
  });
  test('pictures of 0 to 1 and the helper passes themselves give the reference\'s answer too', () => {
    for (const [name, request] of [['ldr', { color }], ['ldr_alb', { color, albedo }], ['ldr_alb_nrm', { color, albedo, normal }], ['ldr_calb_cnrm', { color, albedo, normal, clean: true }]]) agrees(denoise({ ...request, hdr: false }), `${name}_bal`);
    agrees(denoise({ albedo }), 'alb_bal');
    agrees(denoise({ normal }), 'nrm_bal');
  });
  test('the accurate prefilter cleans the helper passes first', () => {
    for (const [q, quality] of [['bal', 'BALANCED'], ['fast', 'FAST']]) {
      const done = {};
      const runs = denoiseRuns({ color, albedo, normal, prefilter: 'ACCURATE' });
      assert.deepEqual(runs.map((r) => r.name), ['albedo', 'normal', 'color']);
      for (const run of runs) done[run.name] = denoise(run.request(done), quality);
      agrees(done.color, `accurate_${q}`);
    }
    assert.equal(denoiseTask(denoiseRuns({ color, albedo, normal, prefilter: 'FAST' })[0].request({})).kind, 'hdr_alb_nrm');
    assert.equal(denoiseTask(denoiseRuns({ color, albedo, normal, prefilter: 'NONE' })[0].request({})).kind, 'hdr_calb_cnrm');
  });
  test('the noise goes and the alpha stays', () => {
    const out = denoise({ color, albedo, normal });
    assert.ok(far(out, clean) < far(color, clean) / 4, `${far(color, clean)} → ${far(out, clean)}`);
    for (let i = 3; i < out.data.length; i += 4) assert.equal(out.data[i], color.data[i]);
  });
  test('the plain loops and each kind of WebAssembly agree', () => {
    const small = picture(32, 16).color;
    const speeds = ['NONE', 'SIMD', 'FUSED'].slice(0, { NONE: 1, SIMD: 2, FUSED: 3 }[denoiseSpeed()]);
    const answers = speeds.map((s) => denoise({ color: small }, 'FAST', {}, new Arena(s)));
    for (const a of answers) assert.ok(far(a, answers[0]) < 1e-5);
  });
  test('cut into tiles the answer is the same', () => {
    const wide = picture(700, 24).color;
    const { reach } = netOf(weightsFile('hdr', 'FAST'));
    assert.ok(tilesFor(700, 24, reach, 416).length > 1);
    const [whole, cut] = [4096, 416].map((most) => denoise({ color: wide }, 'FAST', { most }));
    assert.ok(far(cut, whole) < 1e-6);
  });
  test('exposure, bad numbers and sizes', () => {
    const grey = { width: 32, height: 32, data: new Float32Array(32 * 32 * 4).fill(0.5) };
    assert.ok(Math.abs(autoExposure(grey) - 0.36) < 1e-6);
    const dark = { ...color, data: color.data.map((x, i) => (i % 4 < 3 ? x / 1024 : x)) };
    const [a, b] = [denoise({ color }), denoise({ color: dark })];
    assert.ok(far({ data: b.data.map((x, i) => (i % 4 < 3 ? x * 1024 : x)) }, a) < 1e-4, 'a darker picture is cleaned alike');
    const bad = { ...color, data: color.data.slice() };
    bad.data[400] = NaN; bad.data[804] = Infinity;
    assert.ok(denoise({ color: bad }).data.every(Number.isFinite));
    assert.throws(() => denoise({ color, albedo: grey }), /size/);
  });
});

describe('denoiser settings and node', () => {
  test('new documents use the network; those from before keep their smoothing', () => {
    const doc = createDocument();
    assert.equal(denoiseSettings(doc.render).method, 'NEURAL');
    const old = JSON.parse(serialize(doc));
    for (const scene of [old, ...(old.scenes ?? [])]) if (scene.render) delete scene.render.denoising;
    const { render } = deserialize(JSON.stringify(old));
    assert.equal(denoiseSettings(render).method, 'SMOOTH');
    assert.equal(denoiseSettings(render).viewport.startSample, 1);
    const asked = denoiseSettings({ denoising: { method: 'NEURAL', viewport: { startSample: 5 } } });
    assert.deepEqual([asked.viewport.startSample, asked.viewport.prefilter, asked.quality], [5, 'FAST', 'HIGH']);
  });
  test('a Denoise node waits for its answer, asks once, and is asked again for another picture', async () => {
    let runs = 0;
    const ask = async (request) => { runs++; return { ...request.color, data: request.color.data.map((x) => x / 2) }; };
    const make = (image) => (denoiser) => { const first = denoiser({ color: image, hdr: true, prefilter: 'NONE', quality: 'FAST' }); return first ? denoiser({ color: first, hdr: true, prefilter: 'NONE', quality: 'FAST' }) : null; };
    const out = await settleDenoise(make(color), ask);
    assert.equal(runs, 2);
    assert.ok(Math.abs(out.data[40] - color.data[40] / 4) < 1e-7);
    await settleDenoise(make(color), ask);
    assert.equal(runs, 2, 'kept');
    await settleDenoise(make(albedo), ask);
    assert.equal(runs, 4);
  });
  test('only trees with a neural Denoise node ask for the network', () => {
    // The Denoise node of now always runs the network; the older one, which files from before still hold, only when set to.
    const node = createNode('CMP_DENOISE', 0, 0);
    assert.equal(node.values.method, undefined);
    assert.equal(wantsDenoiser({ nodes: [node] }), true);
    assert.equal(wantsDenoiser({ nodes: [{ ...node, muted: true }] }), false);
    const older = createNode('CMP_DENOISE_V1', 0, 0);
    assert.equal(older.values.method, 'NEURAL');
    assert.equal(wantsDenoiser({ nodes: [older] }), true);
    assert.equal(wantsDenoiser({ nodes: [{ ...older, values: { ...older.values, method: 'SMOOTH' } }] }), false);
    assert.equal(wantsDenoiser({ nodes: [{ type: 'GROUP', group: { graph: { nodes: [node] } } }] }), true);
    assert.equal(wantsDenoiser({ nodes: [{ type: 'CMP_BLUR' }] }), false);
  });
});
