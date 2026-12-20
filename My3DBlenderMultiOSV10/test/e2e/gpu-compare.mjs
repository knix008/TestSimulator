// Renders the same scenes on the CPU engine (in Node) and on the GPU engine (in headless Edge or Chrome) and compares them in numbers: the
// picture object by object against the CPU's own noise, the one-sample passes pixel by pixel, the light passes, light groups and cryptomatte by
// their means. It has its own small server, so nothing else needs to run.
//
//   node test/e2e/gpu-compare.mjs [--only=name,…] [--nodes] [--no-scenes] [--gpu] [--more=times] [--root=folder] [--engine=folder] [--verbose]
//   --nodes  every shader node and every choice of its menus, read back through the Albedo pass
//   --more   so many times the samples, to see past the noise
//   --gpu    the machine's own graphics card instead of the software one
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { BROWSERS, Cdp, freePort, sleep, waitFor } from './cdp.mjs';
import { CHANCE, SCENES, caseScene, nodeCases } from './gpu-scenes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '../..');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name) => process.argv.includes(`--${name}`);

const MODULES = ['core/doc.js', 'core/nodes.js', 'core/mesh.js', 'core/pathtracer.js', 'core/motion.js', 'core/passes.js', 'core/simulation.js'];
const core = async (root) => Object.assign({}, ...await Promise.all(MODULES.map((m) => import(pathToFileURL(path.join(root, 'src', m)).href))));
const sceneOf = (m, job) => (job.cases ? caseScene(m, nodeCases(m, { kinds: job.kinds }).filter((c) => job.cases.includes(c.label)), { shader: job.shader }) : SCENES[job.name](m));

if (!isMainThread) {
  // A CPU worker: rows of one scene at a time.
  const m = await core(workerData.root);
  let held = null;
  parentPort.on('message', (message) => { try { work(message); } catch (error) { parentPort.postMessage({ error: String(error?.stack ?? error) }); } });
  const work = ({ job, seed, y0, y1 }) => {
    const key = JSON.stringify([job, seed]);
    if (held?.key !== key) {
      const { doc, images } = sceneOf(m, job);
      doc.render.seed = seed;
      doc.render.samples *= job.more ?? 1;
      const scene = m.movingScene(doc, { images });
      scene.images = images;
      if (doc.viewLayers[0].usePass.vector) m.addMotion(doc, scene, { images });
      held = { key, scene, bvh: m.buildBVH(scene.positions, scene.shutter) };
    }
    const { scene, bvh } = held;
    const n = scene.width * (y1 - y0);
    const data = new Float32Array(n * 4);
    const extra = Object.fromEntries([['position', 3], ['uv', 2], ['albedo', 3], ['emission', 3], ['materialIndex', 1], ['objectIndex', 1], ['shadow', 1], ['vector', 4], ['named', 3 * (scene.aovs?.length ?? 0)]].map(([k, s]) => [k, new Float32Array(n * s)]));
    const aovs = { depth: new Float32Array(n), normal: new Float32Array(n * 3), extra };
    const light = m.lightPassBuffers(scene, n);
    m.renderRows(scene, bvh, y0, y1, data, { baseRow: y0, aovs, light });
    parentPort.postMessage({ y0, y1, data, aovs, light, width: scene.width, height: scene.height, samples: scene.settings.samples, crypto: scene.crypto, groups: scene.lightGroups, names: scene.aovs, passNames: m.LIGHT_PASSES, media: Boolean(scene.volumes?.length || scene.worldVolume) });
  };
}

/** The CPU's picture and passes of a job. */
async function cpuRender(pool, job, seed, height) {
  const rows = [];
  const step = Math.max(1, Math.ceil(height / (pool.length * 3)));
  for (let y = 0; y < height; y += step) rows.push([y, Math.min(height, y + step)]);
  const parts = [];
  await Promise.all(pool.map((worker) => new Promise((resolve, reject) => {
    const got = (part) => { if (part.error) { worker.off('message', got); reject(new Error(part.error)); return; } parts.push(part); next(); };
    const next = () => { const r = rows.shift(); if (!r) { worker.off('message', got); resolve(); return; } worker.postMessage({ job, seed, y0: r[0], y1: r[1] }); };
    worker.on('message', got);
    next();
  })));
  parts.sort((a, b) => a.y0 - b.y0);
  const join = (pick) => { const all = parts.map(pick); const out = new Float32Array(all.reduce((s, a) => s + a.length, 0)); let at = 0; for (const a of all) { out.set(a, at); at += a.length; } return out; };
  const first = parts[0];
  const data = join((p) => p.data).map((x) => x / first.samples);
  return { width: first.width, height: first.height, samples: first.samples, data, depth: join((p) => p.aovs.depth), normal: join((p) => p.aovs.normal), extra: Object.fromEntries(Object.keys(first.aovs.extra).map((k) => [k, join((p) => p.aovs.extra[k])])), light: Object.fromEntries(Object.keys(first.light).map((k) => [k, join((p) => p.light[k])])), crypto: first.crypto, groups: first.groups, names: first.names, passNames: first.passNames, media: first.media };
}

// ─────────────── comparing

const mean3 = (get, pixels) => { const s = [0, 0, 0]; for (const p of pixels) for (let k = 0; k < 3; k++) s[k] += get(p, k); return s.map((x) => x / Math.max(1, pixels.length)); };
const show = (x) => (Array.isArray(x) ? x.map((v) => v.toFixed(3)).join(' ') : x.toFixed(4));

/** Differences worth reporting, as lines. `a`, `b`: two CPU renders with other random numbers; `g`: the GPU's. */
function compare(a, b, g, { shader = true } = {}) {
  const lines = [];
  const n = a.width * a.height;
  if (g.width !== a.width || g.height !== a.height) return [`size ${g.width}x${g.height} against ${a.width}x${a.height}`];
  const regions = new Map();
  for (let p = 0; p < n; p++) { const id = a.extra.objectIndex[p] || (a.extra.materialIndex[p] ? -a.extra.materialIndex[p] : 0); if (!regions.has(id)) regions.set(id, []); regions.get(id).push(p); }
  const label = (id) => (id === 0 ? 'nothing' : a.crypto.materialNames[a.extra.materialIndex[regions.get(id)[0]] - 1]);
  /** How unsure a region's mean is, from how the two renders differ pixel by pixel. */
  const unsure = (of, pixels) => mean3((p, k) => (of(a, p, k) - of(b, p, k)) ** 2, pixels).map((x) => Math.sqrt(x / 2 / pixels.length));
  const close = (name, id, va, vb, vg, floor = 0.012, noise = [0, 0, 0]) => {
    for (let k = 0; k < va.length; k++) {
      const middle = (va[k] + vb[k]) / 2;
      const allowed = floor + 0.04 * Math.abs(middle) + Math.max(3 * Math.abs(va[k] - vb[k]), 4 * noise[k]);
      if (!(Math.abs(vg[k] - middle) <= allowed)) { lines.push(`${name} at ${id}: CPU ${show(va)} | ${show(vb)}  GPU ${show(vg)}`); return; }
    }
  };
  if (shader) {
    for (const [id, pixels] of regions) {
      if (pixels.length < 12) continue;
      close('picture', label(id), mean3((p, k) => a.data[p * 4 + k], pixels), mean3((p, k) => b.data[p * 4 + k], pixels), mean3((p, k) => g.data[p * 4 + k], pixels), 0.012, unsure((r, p, k) => r.data[p * 4 + k], pixels));
      close('alpha', label(id), [mean3((p) => a.data[p * 4 + 3], pixels)[0]], [mean3((p) => b.data[p * 4 + 3], pixels)[0]], [mean3((p) => g.data[p * 4 + 3], pixels)[0]]);
      const kinds = a.passNames.length;
      a.passNames.forEach((name, slot) => {
        const of = (r) => mean3((p, k) => r.light.v[(p * kinds + slot) * 3 + k] / r.samples, pixels);
        close(name, label(id), of(a), of(b), of(g), 0.015, unsure((r, p, k) => r.light.v[(p * kinds + slot) * 3 + k] / r.samples, pixels));
      });
      (a.groups ?? []).forEach((name, i) => { const of = (r) => mean3((p, k) => r.light.g[(p * a.groups.length + i) * 3 + k] / r.samples, pixels); close(`group ${name}`, label(id), of(a), of(b), of(g)); });
    }
    const all = Array.from({ length: n }, (_, p) => p);
    for (const key of ['objects', 'materials', 'assets']) {
      const ids = new Set(a.light[key].filter((_, i) => i % 2 === 0));
      for (const id of ids) {
        if (!id) continue;
        const share = (r) => { let s = 0; for (let i = 0; i < r.light[key].length; i += 2) if (r.light[key][i] === id) s += r.light[key][i + 1]; return [s / n]; };
        close(`cryptomatte ${key}`, id.toPrecision(5), share(a), share(b), share(g), 0.004);
      }
    }
    void all;
  }
  // One-sample passes: the same ray on both engines. A few pixels at edges may see the neighbour.
  const exact = (name, size, va, vg, tolerance) => {
    const bad = new Map();
    for (let p = 0; p < n; p++) {
      if (!a.depth[p] && name !== 'depth') continue;
      // Which rays scatter before they meet a surface is chance.
      if (a.media && (!a.depth[p] || !g.depth[p])) continue;
      for (let k = 0; k < size; k++) {
        const [x, y] = [va[p * size + k], vg[p * size + k]];
        if (!(Math.abs(x - y) <= tolerance + tolerance * Math.abs(x)) && !(Number.isNaN(x) && Number.isNaN(y))) { const id = a.extra.objectIndex[p] || (a.extra.materialIndex[p] ? -a.extra.materialIndex[p] : 0); if (!bad.has(id)) bad.set(id, []); bad.get(id).push([p, k, x, y]); break; }
      }
    }
    for (const [id, list] of bad) {
      if (id && CHANCE.test(label(id))) {
        const [x, y] = [va, vg].map((values) => mean3((p, k) => (k < size ? values[p * size + k] : 0), regions.get(id)));
        if (x.some((v, k) => Math.abs(v - y[k]) > 0.03 + 1.5 / Math.sqrt(regions.get(id).length))) lines.push(`${name} at ${label(id)}: on average CPU ${show(x)} GPU ${show(y)}`);
        continue;
      }
      const of = regions.get(id)?.length ?? n;
      if (list.length > Math.max(2, of * 0.03)) { const [p, k, x, y] = list[list.length >> 1]; lines.push(`${name} at ${label(id)}: ${list.length} of ${of} pixels differ, e.g. pixel ${p % a.width},${Math.floor(p / a.width)} [${k}] CPU ${x.toPrecision(5)} GPU ${y.toPrecision(5)}`); }
    }
  };
  exact('depth', 1, a.depth, g.depth, 2e-3);
  exact('normal', 3, a.normal, g.normal, 0.01);
  exact('position', 3, a.extra.position, g.extra.position, 2e-3);
  exact('uv', 2, a.extra.uv, g.extra.uv, 2e-3);
  exact('albedo', 3, a.extra.albedo, g.extra.albedo, 0.01);
  exact('emission', 3, a.extra.emission, g.extra.emission, 0.01);
  exact('material index', 1, a.extra.materialIndex, g.extra.materialIndex, 0);
  exact('object index', 1, a.extra.objectIndex, g.extra.objectIndex, 0);
  exact('vector', 4, a.extra.vector, g.extra.vector, 0.02);
  if (a.names?.length) exact('AOV', 3 * a.names.length, a.extra.named, g.extra.named, 0.01);
  let [sa, sb, sg] = [0, 0, 0];
  for (let p = 0; p < n; p++) { sa += a.extra.shadow[p]; sb += b.extra.shadow[p]; sg += g.extra.shadow[p]; }
  close('shadow catcher', 'the picture', [sa / n], [sb / n], [sg / n], 0.004);
  return lines;
}

/** In the page: renders a job on the GPU and gives it in the CPU buffers' shape. */
const inPage = `
window.renderJob = async (job) => {
  const m = Object.assign({}, ...await Promise.all(${JSON.stringify(MODULES)}.map((x) => import('/src/' + x))));
  const { renderPathGPU } = await import('/src/ui/gpupath.js');
  const s = await import('/test/e2e/gpu-scenes.mjs');
  const { doc, images } = job.cases ? s.caseScene(m, s.nodeCases(m, { kinds: job.kinds }).filter((c) => job.cases.includes(c.label)), { shader: job.shader }) : s.SCENES[job.name](m);
  doc.render.engine = 'GPU';
  doc.render.samples *= job.more ?? 1;
  let [longest, last] = [0, performance.now()];
  const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
  const started = performance.now();
  let firstProgress = 0;
  let r;
  try { r = await renderPathGPU(doc, images, { onProgress: () => { firstProgress ||= performance.now() - started; } }).promise; } catch (error) { clearInterval(beat); return { error: String(error?.stack ?? error), unsupported: Boolean(error?.unsupported), listing: error?.listing }; }
  clearInterval(beat);
  const n = r.width * r.height;
  const pick = (img, size) => { const out = new Float32Array(n * size); for (let p = 0; p < n; p++) for (let k = 0; k < size; k++) out[p * size + k] = img.data[p * 4 + k]; return out; };
  const p = r.passes;
  const names = Object.keys(p.aovs);
  const named = new Float32Array(n * 3 * names.length);
  names.forEach((name, i) => { for (let q = 0; q < n; q++) for (let k = 0; k < 3; k++) named[(q * names.length + i) * 3 + k] = p.aovs[name].data[q * 4 + k]; });
  const arrays = { data: r.data, depth: pick(p.depth, 1), normal: pick(p.normal, 3).map((x) => x * 2 - 1), 'extra.position': pick(p.position, 3), 'extra.uv': pick(p.uv, 2), 'extra.albedo': pick(p.albedo, 3), 'extra.emission': pick(p.emission, 3), 'extra.materialIndex': pick(p.materialIndex, 1), 'extra.objectIndex': pick(p.objectIndex, 1), 'extra.shadow': pick(p.shadow, 1), 'extra.vector': pick(p.vector, 4), 'extra.named': named, ...Object.fromEntries(Object.entries(r.raw).map(([k, v]) => ['light.' + k, v])) };
  const lengths = [];
  const all = new Float32Array(Object.values(arrays).reduce((s, a) => s + a.length, 0));
  let at = 0;
  for (const [k, v] of Object.entries(arrays)) { lengths.push([k, v.length]); all.set(v, at); at += v.length; }
  await fetch('/result', { method: 'POST', body: all });
  return { width: r.width, height: r.height, lengths, ms: performance.now() - started, first: firstProgress, longest, samples: doc.render.samples, problems: r.problems };
};
window.ready = true;`;

async function main() {
  const root = path.resolve(arg('root') ?? project);
  let result = null;
  const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/result') { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { result = Buffer.concat(parts); res.end('ok'); }); return; }
    if (url === '/') { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/","three/":"/three/"}}</script><script type="module">${inPage}</script>`); return; }
    const file = url.startsWith('/three/') ? path.join(project, 'node_modules', url) : path.join(url.startsWith('/test/') ? project : root, url);
    // The GPU engine itself comes from the project, or from --engine (to see that a wrong one is found out).
    const own = /^\/src\/ui\/gpu[^/]*\.js$/.test(url) ? path.join(arg('engine') ?? project, url) : file;
    fs.readFile(own, (error, data) => { if (error) { res.statusCode = 404; res.end(); return; } res.setHeader('content-type', types[path.extname(own)] ?? 'application/octet-stream'); res.setHeader('cache-control', 'no-store'); res.end(data); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const exe = BROWSERS.find((x) => fs.existsSync(x));
  if (!exe) throw new Error('Edge or Chrome is needed');
  const port = await freePort();
  // --profile=dir keeps the browser's own store between runs, as the app keeps it: programs the driver built before come from it.
  const profile = arg('profile') ? (fs.mkdirSync(arg('profile'), { recursive: true }), arg('profile')) : fs.mkdtempSync(path.join(os.tmpdir(), 'my3d-gpu-'));
  const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    ...(flag('gpu') ? ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), 'about:blank'], { stdio: 'ignore' });
  const kill = () => { if (browser.exitCode !== null) return; if (process.platform === 'win32') spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/T', '/F', '/PID', String(browser.pid)], { stdio: 'ignore' }); else browser.kill('SIGKILL'); };
  process.once('exit', kill);
  const pool = Array.from({ length: Math.max(1, Math.min(12, os.cpus().length - 2)) }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { root } }));
  let failed = 0;
  let passed = 0;
  let cdp;
  try {
    const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'));
    cdp = await new Cdp(target.webSocketDebuggerUrl).open();
    const open = async () => { await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }); await waitFor(() => cdp.evaluate('window.ready === true'), 60000); };
    cdp.on('Runtime.consoleAPICalled', (p) => { if (flag('verbose') || p.type === 'error') console.log('  page:', p.args.map((x) => x.value ?? x.description).join(' ').slice(0, 600)); });
    cdp.on('Log.entryAdded', (p) => { if (!/favicon/.test(p.entry.url ?? '')) console.log('  page:', p.entry.text.slice(0, 600)); });
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await open();
    console.log(`  card: ${await cdp.evaluate("(() => { const gl = document.createElement('canvas').getContext('webgl2'); window.caps = ['MAX_DRAW_BUFFERS', 'MAX_COLOR_ATTACHMENTS', 'MAX_TEXTURE_IMAGE_UNITS', 'MAX_FRAGMENT_UNIFORM_VECTORS', 'MAX_3D_TEXTURE_SIZE', 'MAX_TEXTURE_SIZE'].map((k) => k + ' ' + gl.getParameter(gl[k])).join(', '); const x = gl?.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'none'; })()")}\n  ${await cdp.evaluate("window.caps")}`);
    const m = await core(root);
    const only = arg('only')?.split(',');
    const jobs = [];
    if (!flag('no-scenes')) for (const name of Object.keys(SCENES)) if (!only || only.some((o) => name.includes(o))) jobs.push({ name });
    if (flag('nodes')) {
      const { GLSL_NODES } = await import(pathToFileURL(path.join(project, 'src/ui/gpunodes.js')).href);
      void GLSL_NODES;
      const cases = nodeCases(m).filter((c) => !only || only.some((o) => c.label.includes(o)));
      for (const shader of [false, true]) { const list = cases.filter((c) => c.shader === shader); const size = shader ? 10 : 20; for (let i = 0; i < list.length; i += size) jobs.push({ name: `${shader ? 'shaders' : 'nodes'} ${i / size + 1}`, cases: list.slice(i, i + size).map((c) => c.label), shader }); }
    }
    for (const job of jobs) {
      job.more = Number(arg('more') ?? 1);
      const started = performance.now();
      result = null;
      let info = await cdp.evaluate(`window.renderJob(${JSON.stringify(job)})`).catch((error) => ({ error: String(error) }));
      // One node the GPU side does not have holds up a whole scene of them: those are named and the others go on.
      const dropped = [];
      while (info.unsupported && job.cases && job.cases.length) {
        const bad = job.cases.filter((c) => info.error.includes(`${c}:`));
        if (!bad.length) break;
        dropped.push(...bad);
        job.cases = job.cases.filter((c) => !bad.includes(c));
        info = job.cases.length ? await cdp.evaluate(`window.renderJob(${JSON.stringify(job)})`).catch((error) => ({ error: String(error) })) : { none: true };
      }
      for (const d of dropped) console.log(`  CPU ONLY  ${d}`);
      if (info.none) continue;
      if (info.error) { failed++; console.log(`  FAIL  ${job.name}: ${info.error}`); if (info.listing && flag('verbose')) fs.writeFileSync(path.join(os.tmpdir(), 'my3d-gpu-shader.txt'), info.listing); continue; }
      const floats = new Float32Array(result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength));
      const g = { width: info.width, height: info.height, samples: info.samples, extra: {}, light: {} };
      let at = 0;
      for (const [key, length] of info.lengths) { const part = floats.subarray(at, at + length); at += length; const [a, b] = key.split('.'); if (b) g[a][b] = part; else g[a] = part; }
      const gpuMs = performance.now() - started;
      let [a, b] = [];
      try { a = await cpuRender(pool, job, 1, info.height); b = job.cases && !job.shader ? a : await cpuRender(pool, job, 1001, info.height); } catch (error) { failed++; console.log(`  FAIL  ${job.name}: on the CPU, ${String(error.message).split('\n').slice(0, 4).join(' ')}`); continue; }
      const lines = compare(a, b, g, { shader: !job.cases || job.shader });
      const time = `GPU ${Math.round(gpuMs)} ms (first picture ${Math.round(info.first)} ms, longest pause ${Math.round(info.longest)} ms), both CPU ${Math.round(performance.now() - started - gpuMs)} ms`;
      if (lines.length) { failed++; console.log(`  FAIL  ${job.name}  ${time}`); for (const line of lines.slice(0, flag('verbose') ? 200 : 25)) console.log(`        ${line}`); } else { passed++; console.log(`  PASS  ${job.name}  ${time}`); }
    }
  } finally {
    cdp?.send('Browser.close').catch(() => {});
    for (const w of pool) w.terminate();
    server.close();
    await sleep(800);
    kill();
    if (!arg('profile')) try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ }
  }
  console.log(`\n  ${passed} scenes agree, ${failed} do not`);
  process.exit(failed ? 1 : 0);
}

if (isMainThread) await main();
