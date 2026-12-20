// The real-time renderer and the compositor on the graphics card, checked in numbers inside a headless browser. Runs on its own: a small static
// server on a free port (no bundler), a browser with a profile of its own. Prints "Realtime: <passed> passed, <failed> failed".
//   node test/e2e/realtime-check.mjs            software drawing, the same on every machine
//   MY3D_GPU=1 node test/e2e/realtime-check.mjs the machine's own graphics card
//   CHECK_ONLY=<text>                           only the tests whose title has it
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSERS, Cdp, freePort, launchBrowser, waitFor } from './cdp.mjs';
import { resultLine } from './report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.env.CHECK_SHOTS ?? null;
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };

/** The sources as they are: bare imports of three are pointed at its files, a style sheet imported by a script becomes one that adds it. */
export async function serveSources() {
  const server = http.createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    const send = (body, type) => { response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); response.end(body); };
    if (name === '/blank.html') { send('<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script>window.__my3d = {}</script>', 'text/html'); return; }
    if (name === '/') {
      const defines = `<script>${['__APP_VERSION__', '__BUILD_TIME__', '__APP_NAME__', '__BUILD_DATE__', '__BUILD_COMMIT__'].map((k) => `window.${k}=${JSON.stringify(k === '__APP_NAME__' ? 'My3DBlender' : '1.0.0')}`).join(';')}</script>`;
      send(fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('<head>', `<head>${defines}`), 'text/html');
      return;
    }
    const file = [path.join(root, name), path.join(root, 'public', name)].find((f) => f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { response.writeHead(404); response.end(); return; }
    const ext = path.extname(file);
    if (ext === '.css') {
      const css = fs.readFileSync(file, 'utf8');
      if (request.headers['sec-fetch-dest'] === 'style') send(css, 'text/css');
      else send(`const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.append(s);`, 'text/javascript');
    } else if (ext === '.js') send(fs.readFileSync(file, 'utf8').replace(/(from\s*|import\s*\(?\s*)(['"])three(\/[^'"]*)?\2/g, (_, before, q, rest) => `${before}${q}${rest ? `/node_modules/three${rest}` : '/node_modules/three/build/three.module.js'}${q}`), MIME[ext]);
    else send(fs.readFileSync(file), MIME[ext] ?? 'application/octet-stream');
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${port}/`, stop: () => { server.closeAllConnections?.(); server.close(); } };
}

/** The browser with the machine's own card; `launchBrowser` always draws in software. */
async function launchHardware(url) {
  const exe = BROWSERS.find((f) => fs.existsSync(f));
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'my3d-rt-'));
  const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1600,950', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--force_high_performance_gpu', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });
  const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'));
  const cdp = await new Cdp(target.webSocketDebuggerUrl).open();
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description).join(' ')); });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url });
  await waitFor(() => cdp.evaluate('document.readyState === "complete" && Boolean(window.__my3d)'), 30000);
  return { cdp, browser, errors, stop: () => { cdp.send('Browser.close').catch(() => {}); setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ } }, 1500); } };
}

const hardware = process.env.MY3D_GPU === '1';
const server = await serveSources();
const { cdp, errors, stop } = await (hardware ? launchHardware : launchBrowser)(`${server.url}blank.html`);
const run = (fn, ...args) => cdp.evaluate(`(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`);
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const results = [];
const only = process.env.CHECK_ONLY?.toLowerCase();
async function test(name, fn) {
  if (only && !name.toLowerCase().includes(only)) return;
  const started = performance.now();
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before) throw new Error(`page errors: ${errors.slice(before).join(' | ').slice(0, 900)}`);
    results.push({ name, ok: true });
    console.log(resultLine({ status: 'pass', name, ms: performance.now() - started }));
  } catch (error) {
    if (process.env.CHECK_VERBOSE) console.log(errors.slice(before).join("\n"));
    const message = [error.message, ...(error.message.startsWith('page errors') ? [] : errors.slice(before, before + 4))].join('\n');
    results.push({ name, ok: false, error: message });
    console.log(resultLine({ status: 'fail', name, ms: performance.now() - started, error: message }));
  }
}

// ─────────────── the compositor
/** Runs in the page: pictures to composite, and a tree round one node. */
const compositorKit = async () => {
  const [nodes, gpu, passesOf] = await Promise.all([import('/src/core/nodes.js'), import('/src/ui/gpucomp.js'), import('/src/core/passes.js')]);
  let seed = 7;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return ((seed >>> 8) & 0xffffff) / 0xffffff; };
  const image = (w, h, f) => { const data = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x / w, y / h, x, y), (y * w + x) * 4); return { width: w, height: h, data }; };
  const pictures = (w, h) => {
    const g = (v) => [v, v, v, 1];
    const wave = (u, v, k) => 0.5 + 0.5 * Math.sin(u * 9 + k) * Math.cos(v * 7 - k * 2);
    return {
      colour: image(w, h, (u, v, x, y) => { const spot = Math.hypot(u - 0.6, v - 0.4) < 0.12 ? 2.3 : 0; return [wave(u, v, 0) + spot + rnd() * 0.15, wave(u, v, 1) + spot * 0.7 + rnd() * 0.15, wave(u, v, 2) + rnd() * 0.15, (x + y) % 11 === 0 ? 0.2 + 0.8 * rnd() : 1]; }),
      other: image(w, h, (u, v) => [u, v, rnd(), 0.25 + 0.75 * u]),
      green: image(w, h, (u, v) => (Math.hypot(u - 0.5, v - 0.5) < 0.3 ? [0.8 + rnd() * 0.1, 0.45 * v + 0.3, 0.35, 1] : [0.05 + rnd() * 0.05, 0.7 + rnd() * 0.2, 0.1 + rnd() * 0.05, 1])),
      depth: image(w, h, (u, v) => (v < 0.2 ? g(Infinity) : g(2 + 12 * u + rnd()))),
      near: image(w, h, (u, v) => g(3 + 9 * v + rnd())),
      mask: image(w, h, (u, v) => g(Math.hypot(u - 0.5, v - 0.5) < 0.25 ? 1 : Math.hypot(u - 0.2, v - 0.2) < 0.1 ? 0.4 + 0.6 * rnd() : 0)),
      wide: image(w, h, (u, v) => g(Math.hypot(u - 0.5, v - 0.5) < 0.42 ? 1 : 0)),
      holes: image(w, h, (u, v) => (Math.hypot(u - 0.5, v - 0.4) < 0.22 ? [0.1, 0.1, 0.1, 0] : [u, v, rnd(), 1])),
      uv: image(w, h, (u, v) => (u > 0.9 ? [0, 0, 0, 1] : [u * 0.8 + 0.1 * Math.sin(v * 8), v * 0.9 + 0.05, 0, 1])),
      speed: image(w, h, (u, v) => [Math.sin(v * 6) * 9, (u - 0.5) * 12, 0, 0]),
      index: image(w, h, (u) => g(Math.floor(u * 5))),
    };
  };
  const crypto = (w, h) => {
    const [a, b] = ['Cube', 'Floor'].map(passesOf.cryptoHash);
    const one = image(w, h, (u) => (u < 0.5 ? [a, 0.7, b, 0.3] : [b, 1, 0, 0]));
    const two = image(w, h, () => [0, 0, 0, 0]);
    return { CryptoObject00: one, CryptoObject01: two, CryptoMaterial00: one, CryptoAsset00: one };
  };
  // Which picture goes into which input.
  const feed = (as, socket) => {
    const type = as.replace(/_V1$/, '');
    if (/Depth B/.test(socket)) return 'near';
    if (/Depth/.test(socket)) return 'depth';
    if (/UV/.test(socket)) return 'uv';
    if (/Speed|Vector/.test(socket)) return 'speed';
    if (/ID/.test(socket)) return 'index';
    if (/Outer/.test(socket)) return 'wide';
    if (/Inner|Mask|Matte|^Alpha$/.test(socket)) return 'mask';
    if (type === 'CMP_NORMALIZE' || type === 'CMP_MAP_VALUE') return 'depth';
    if (type === 'CMP_INPAINT') return 'holes';
    if (/KEY|SPILL/.test(type) && socket === 'Image') return 'green';
    if (/^(B|Foreground|Key Image|Image B|Determinator|S|G|V)$/.test(socket)) return 'other';
    return 'colour';
  };
  const single = (type, values, output, linked = true, bare = [], numbers = []) => {
    const graph = { kind: 'COMPOSITOR', nodes: [], links: [] };
    const source = nodes.createNode('CMP_RENDER_LAYERS');
    const node = nodes.createNode(type, 0, 0, values);
    const out = nodes.createNode('CMP_OUTPUT');
    graph.nodes.push(source, node, out);
    if (linked) for (const s of nodes.nodeSockets(node).inputs) if ((s.type === 'IMAGE' || numbers.includes(s.name)) && !bare.includes(s.name)) graph.links.push({ from: source.id, out: `AOV ${feed(type, s.name)}`, to: node.id, in: s.name });
    graph.links.push({ from: node.id, out: output, to: out.id, in: 'Image' });
    return graph;
  };
  const difference = (a, b) => {
    if (a.width !== b.width || a.height !== b.height) return { worst: Infinity, bad: -1 };
    let [worst, bad, where] = [0, 0, -1];
    for (let i = 0; i < a.data.length; i++) {
      const [x, y] = [a.data[i], b.data[i]];
      if (Object.is(x, y) || x === y || (Number.isNaN(x) && Number.isNaN(y))) continue;
      const d = Math.abs(x - y) / Math.max(1, Math.abs(x));
      if (!(d <= worst)) { worst = d; where = i; }
      if (!(d <= 1 / 255)) bad++;
    }
    return { worst, bad, where, cpu: a.data[where], gpu: b.data[where] };
  };
  // A clip of footage with a lens, tracks and a plane, as the nodes for footage read it.
  const clips = [[48, 32], [61, 43]].map(([width, height], k) => {
    const track = (id, x, y, dx, dy) => ({ id, name: id, points: Object.fromEntries([0, 1, 2, 3].map((f) => [f, [x + dx * f, y + dy * f]])) });
    return {
      id: `c${k}`, kind: 'IMAGES', frames: [0, 1, 2, 3], length: 4, width, height, start: 1, camera: { sensor: 36, lens: 30, k1: 0.12 - k * 0.3, k2: 0.03, model: ['POLYNOMIAL', 'DIVISION'][k] },
      tracks: [track('a', 10, 8, 1.3, 0.6), track('b', 36, 10, 1.1, 0.9), track('c', 20, 25, 0.8, 0.4)], stabilization: { useRotation: true, useScale: true },
      planes: [{ id: 'p', keys: {}, corners: Object.fromEntries([0, 1, 2, 3].map((f) => [f, [[8 + f, 5], [38, 8 + f], [35, 27], [5, 24 - f]]])) }],
    };
  });
  const clipFrame = (clip, n) => ({ width: clip.width, height: clip.height, rgba: Uint8ClampedArray.from({ length: clip.width * clip.height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37 + n * 50 + (i >> 5)) % 256)) });
  const extra = { doc: { frame: 2, clips, masks: [] }, clipFrame };
  window.kit = { nodes, gpu, image, pictures, crypto, single, difference, rnd, extra };
};

await test('every compositor node gives the same picture on the card as on the CPU, to 1/255, with many settings', async () => {
  await run(compositorKit);
  const out = await run(() => {
    const { nodes, gpu, pictures, crypto, single, difference, extra } = window.kit;
    const { NODE_TYPES, evalCompositor, nodeSockets, createNode } = nodes;
    const CURVES = ['0,0 1,1', '0,0.1 0.3,0.2 0.6,0.8 1,0.9', '0,1 1,0'];
    const EXTRA = {
      CMP_BLUR_V1: [{ Size: 0 }, { Size: 1 }, { Size: 19 }], CMP_DILATE_V1: [{ Distance: 1 }, { Distance: 11 }, { Distance: -4 }, { Distance: 5, mode: 'DISTANCE' }, { Distance: -5, mode: 'DISTANCE' }, { Distance: 33 }],
      CMP_KEYING_V1: [{ 'Pre Blur': 2, 'Post Blur': 2, Dilate: -3, 'Clip Black': 0.1, 'Clip White': 0.8 }, { Dilate: 2, 'Screen Balance': 0.1, 'Despill Balance': 0.9 }],
      CMP_CURVES_V1: [{ curve: CURVES[1], curveR: CURVES[2], curveG: CURVES[1] }, { curve: CURVES[2], Fac: 0.4 }], CMP_POSTERIZE: [{ Steps: 10 }, { Steps: 3 }, { Steps: 6.5 }],
      CMP_BOX_MASK_V1: [{ Angle: 0.6, X: 0.4, Value: 0.8 }, { Width: 0.9, Height: 0.1 }], CMP_ELLIPSE_MASK_V1: [{ Angle: -1.1, Width: 0.7, Height: 0.4 }],
      CMP_DIRECTIONAL_BLUR_V1: [{ Distance: 0.1, Angle: 0.7, Spin: 0.2, Zoom: 0.3 }, { Distance: 0, Spin: 0.8, X: 0.2 }], CMP_BOKEH_BLUR_V1: [{ Size: 9, Blades: 5, Angle: 0.3 }, { Size: 3.5, Blades: 3 }],
      CMP_TRANSFORM_V1: [{ X: 7, Y: -4, Angle: 0.5, Scale: 1.4 }, { Scale: 0.5 }], CMP_CORNER_PIN_V1: [{ 'Upper Left X': 0.2, 'Upper Left Y': 0.9, 'Lower Right X': 0.8, 'Lower Right Y': 0.15 }], CMP_CROP_V1: [{ Left: 0.1, Right: 0.7, Bottom: 0.3, Top: 0.9 }],
      CMP_LENS_DISTORT_V1: [{ Distortion: 0.2, Dispersion: 0.1 }, { Distortion: -0.3 }], CMP_INPAINT_V1: [{ Distance: 0 }, { Distance: 3 }, { Distance: 100 }], CMP_KUWAHARA_V1: [{ Size: 1 }, { Size: 9 }], CMP_SUN_BEAMS_V1: [{ X: 0.1, Y: 0.9, Length: 0.8 }],
      ...Object.fromEntries(['CMP_STABILIZE_V1', 'CMP_MOVIE_DISTORTION_V1', 'CMP_PLANE_TRACK_DEFORM_V1', 'CMP_KEYING_SCREEN_V1'].map((k) => [k, [{ clip: 'c1' }, { clip: 'c1', direction: 'DISTORT', samples: 4, shutter: 0.8 }, { clip: 'gone' }, { direction: 'INVERT', filter: 'NEAREST' }]])),
      CMP_GLARE_V1: [{ Threshold: 0.4, Strength: 1.5, Size: 5 }], CMP_HSV_V1: [{ Hue: 0.8, Saturation: 1.7, Value: 0.6 }, { Hue: 0.1, Saturation: 0.2 }], CMP_CRYPTOMATTE: [{ matteId: 'Cube' }, { matteId: 'Floor, Cube', source: 'MATERIAL' }, { matteId: 'Floor', source: 'ASSET' }],
      CMP_ID_MASK_V1: [{ Index: 0 }, { Index: 3 }], CMP_COLOR_BALANCE_V1: [{ Lift: [1.1, 0.9, 1], Gamma: [0.8, 1.4, 1], Gain: [1.2, 1, 0.7] }], CMP_COLOR_CORRECTION_V1: [{ Saturation: 0.3, Contrast: 1.4, Gamma: 1.8, Gain: 1.2, Lift: 0.05, Shadows: 1.3, Midtones: 0.8, Highlights: 0.6 }],
      CMP_VECTOR_BLUR_V1: [{ Samples: 5, Shutter: 1 }], CMP_PIXELATE_V1: [{ Size: 7 }, { Size: 100 }], CMP_BILATERAL_V1: [{ Size: 0 }, { Size: 9, Threshold: 0.4 }], CMP_DISTANCE_KEY_V1: [{ space: 'YCC', Tolerance: 0.2, Falloff: 0.3 }], CMP_CHROMA_KEY_V1: [{ 'Key Color': [0.05, 0.8, 0.1], Cutoff: 0.5, Falloff: 0.7 }],
      CMP_BLUR: ['FLAT', 'TENT', 'QUAD', 'CUBIC', 'CATROM', 'GAUSS', 'MITCH', 'FAST_GAUSS'].map((filter_type) => ({ Size: [7, 3.5, 0], filter_type })).concat([{ Size: [0, 12, 0] }, { Size: [60, 60, 0] }]),
      CMP_CURVES: [{ curves: { C: [[0, 0.1], [0.3, 0.2], [0.6, 0.8], [1, 0.9]], R: [[0, 1], [1, 0]] } }, { curves: { C: [[0, 0.1], [0.3, 0.2], [0.6, 0.8], [1, 0.9]] }, tone: 'FILMLIKE' }, { curves: { G: [[0, 0.1], [0.3, 0.2], [0.6, 0.8], [1, 0.9]] }, extend: 'HORIZONTAL', Fac: 0.4, 'White Level': [0.7, 0.8, 0.9, 1] }],
      CMP_HUE_CORRECT: [{ curves: { H: [[0.1, 0.4], [0.5, 0.7], [0.8, 0.5]], S: [[0.2, 0.1], [0.7, 0.9]] } }], CMP_VECTOR_CURVES: [{ curves: { X: [[-1, 1], [0, 0.4], [1, -1]] } }],
      CMP_MIX: nodes.NODE_TYPES.CMP_MIX.options.blend.flatMap((blend) => [{ blend, Fac: 0.6 }, { blend, Fac: 0.8, use_alpha: true, use_clamp: true }]), CMP_COLOR_BALANCE: ['LIFT_GAMMA_GAIN', 'OFFSET_POWER_SLOPE'].map((correction_method) => ({ correction_method, 'Base Lift': 0.1, 'Color Gamma': [0.8, 1.4, 1, 1], 'Base Gain': 1.2, 'Color Power': [1.5, 0.8, 1, 1], 'Base Slope': 0.8, 'Base Offset': 0.05 })).concat([{ correction_method: 'WHITEPOINT', 'Input Temperature': 4000 }]),
      CMP_FLIP: [{ 'Flip X': 1 }, { 'Flip Y': 1 }, { 'Flip X': 1, 'Flip Y': 1 }], CMP_NORMAL: [{ direction: [0.4, -0.3, 0.7] }], CMP_MAP_VALUE: [{ offset: -0.4, size: 2, use_min: true, min: 0.1, use_max: true, max: 0.8 }], CMP_CRYPTOMATTE: [{ matteId: 'Cube' }],
      ...Object.fromEntries(['CMP_SEPARATE', 'CMP_COMBINE'].map((k) => [k, ['RGB', 'HSV', 'HSL', 'YUV', 'YCC'].flatMap((mode) => ['ITUBT601', 'ITUBT709', 'JFIF'].map((ycc_mode) => ({ mode, ycc_mode })))])),
      ...Object.fromEntries(['BILINEAR', 'BICUBIC', 'NEAREST'].flatMap((filter_type, i) => [['CMP_TRANSLATE', { X: 7.3, Y: -4.6 }], ['CMP_ROTATE', { Angle: 0.5 }]].map(([k, v]) => [k, i, { ...v, filter_type, interpolation: filter_type }])).reduce((m, [k, , v]) => m.set(k, [...(m.get(k) ?? []), v]), new Map())),
    };
    const [W, H] = [61, 43];
    const aovs = pictures(W, H);
    const passes = { aovs, light: crypto(W, H), depth: aovs.depth };
    const render = aovs.colour;
    const rows = [];
    for (const [type, spec] of Object.entries(NODE_TYPES)) {
      if (!type.startsWith('CMP_') || ['CMP_RENDER_LAYERS', 'CMP_OUTPUT', 'CMP_VIEWER'].includes(type)) continue;
      const settings = [{}, ...(EXTRA[type] ?? [])];
      for (const [name, list] of Object.entries(spec.options ?? {})) for (const value of list) settings.push({ [name]: value });
      for (const s of spec.inputs) if (s.type === 'VALUE') settings.push({ [s.name]: (s.def ?? 0) * 0.5 + 0.17 }, { [s.name]: (s.def ?? 0) * 1.5 + 0.3 });
      const row = { type, settings: 0, gpu: 0, cpu: 0, worst: 0, bad: [], failed: [] };
      const optional = spec.inputs.filter((s) => s.type === 'IMAGE').slice(1).map((s) => [s.name]);
      // A number may be a picture too: each on its own, or all where there is nothing else.
      const numbers = spec.comp ? spec.inputs.filter((s) => s.type !== 'IMAGE').map((s) => s.name) : [];
      const always = spec.comp && !spec.inputs.some((s) => s.type === 'IMAGE') ? numbers : [];
      const cases = [...settings.map((values) => ({ values, bare: [], by: always })), ...optional.map((bare) => ({ values: {}, bare, by: always })), ...(always.length || numbers.length > 12 ? [] : numbers.map((n) => ({ values: {}, bare: [], by: [n] })))];
      for (const { values, bare, by } of cases) for (const output of nodeSockets(createNode(type, 0, 0, values)).outputs.filter((o) => o.type === 'IMAGE' || spec.comp).map((o) => o.name)) {
        const graph = single(type, values, output, true, bare, by);
        const cpu = evalCompositor(graph, render, passes, extra);
        const card = gpu.evalCompositorGPU(graph, render, passes, extra);
        const report = gpu.gpuCompositorReport();
        const d = difference(cpu, card);
        row.settings++;
        if (report.gpu.includes(type)) row.gpu++; else row.cpu++;
        row.worst = Math.max(row.worst, d.worst);
        row.failed.push(...report.failed);
        if (d.bad) row.bad.push({ values, bare, by, output, ...d });
      }
      rows.push(row);
    }
    return { rows, unavailable: gpu.gpuCompositorReport().unavailable, stay: Object.keys(gpu.CPU_NODES) };
  });
  if (process.env.CHECK_VERBOSE) for (const r of out.rows) console.log(`      ${r.type.padEnd(24)} ${String(r.settings).padStart(3)} settings  card ${String(r.gpu).padStart(3)}  CPU ${String(r.cpu).padStart(3)}  worst ${r.worst.toExponential(1)}`);
  assert(!out.unavailable, `no card: ${out.unavailable}`);
  const failed = out.rows.filter((r) => r.failed.length);
  assert(!failed.length, `shaders failed: ${failed.map((r) => `${r.type}: ${r.failed[0]}`).join(' | ').slice(0, 1500)}`);
  const bad = out.rows.filter((r) => r.bad.length);
  assert(!bad.length, bad.map((r) => `${r.type} ${JSON.stringify(r.bad[0])} (+${r.bad.length - 1})`).join('\n'));
  const onCpu = out.rows.filter((r) => !r.gpu && !out.stay.includes(r.type)).map((r) => r.type);
  assert(!onCpu.length, `never ran on the card: ${onCpu.join(', ')}`);
});

await test('a compositor tree mixes card and CPU nodes, groups included, and comes out as on the CPU', async () => {
  await run(compositorKit);
  const out = await run(() => {
    const { nodes, gpu, pictures, difference } = window.kit;
    const { createNode, evalCompositor, makeGroup } = nodes;
    const aovs = pictures(64, 48);
    const passes = { aovs, depth: aovs.near };
    const g = { kind: 'COMPOSITOR', nodes: [], links: [] };
    const add = (type, values) => { const n = createNode(type, 0, 0, values); g.nodes.push(n); return n; };
    const link = (a, out_, b, in_) => g.links.push({ from: a.id, out: out_, to: b.id, in: in_ });
    const [src, blur, edge, mix, glare, out_] = [add('CMP_RENDER_LAYERS'), add('CMP_BLUR', { Size: [3, 3, 0] }), add('CMP_DOUBLE_EDGE'), add('CMP_SET_ALPHA'), add('CMP_EXPOSURE', { Exposure: 0.6 }), add('CMP_OUTPUT')];
    link(src, 'Image', blur, 'Image'); link(src, 'AOV mask', edge, 'Inner Mask'); link(src, 'AOV wide', edge, 'Outer Mask');
    link(blur, 'Image', mix, 'Image'); link(edge, 'Mask', mix, 'Alpha'); link(mix, 'Image', glare, 'Image'); link(glare, 'Image', out_, 'Image');
    const flat = evalCompositor(g, aovs.colour, passes);
    const one = gpu.evalCompositorGPU(g, aovs.colour, passes);
    const report = gpu.gpuCompositorReport();
    makeGroup(g, [blur.id, glare.id, mix.id]);
    const two = gpu.evalCompositorGPU(g, aovs.colour, passes);
    return { one: difference(flat, one), two: difference(flat, two), report, inGroup: gpu.gpuCompositorReport().gpu, after: evalCompositor(g, aovs.colour, passes) instanceof Object };
  });
  assert(out.one.bad === 0 && out.two.bad === 0, JSON.stringify(out));
  assert(out.report.gpu.length === 3 && !out.report.failed.length && out.inGroup.length === 3, JSON.stringify(out.report));
  assert(out.report.downloads === 1, `only the answer is read back: ${out.report.downloads}`);
});

await test('a picture moved, turned and scaled between nodes of the card lies there as on the CPU, without being read back', async () => {
  await run(compositorKit);
  const out = await run(() => {
    const { nodes, gpu, pictures, difference } = window.kit;
    const { createNode, evalCompositor, nodeSockets } = nodes;
    const rows = [];
    for (const [w, h] of [[64, 48], [61, 43]]) for (const [type, values] of [['CMP_TRANSLATE', { X: 7, Y: -4 }], ['CMP_TRANSLATE', { X: 7.3, Y: -4.6 }], ['CMP_ROTATE', { Angle: 0.5 }], ['CMP_SCALE', { X: 0.6, Y: 1.7 }]]) for (const mode of ['NEAREST', 'BILINEAR', 'BICUBIC']) for (const wrap of type === 'CMP_TRANSLATE' ? [0, 1] : [0]) {
      const aovs = pictures(w, h);
      const spec = nodes.NODE_TYPES[type];
      const how = Object.entries(spec.options ?? {}).find(([, list]) => list.includes('BICUBIC') || list.includes('Bicubic'))[0];
      const g = { kind: 'COMPOSITOR', links: [], nodes: [createNode('CMP_RENDER_LAYERS'), createNode('CMP_EXPOSURE', 0, 0, { Exposure: 0.4 }), createNode(type, 0, 0, { ...values, [how]: spec.options[how].find((x) => x.toUpperCase() === mode), ...(wrap ? { wrap_axis: 'BOTH' } : {}) }), createNode('CMP_INVERT'), createNode('CMP_ALPHA_OVER'), createNode('CMP_OUTPUT')] };
      const link = (a, b, to) => g.links.push({ from: g.nodes[a].id, out: 'Image', to: g.nodes[b].id, in: to });
      link(0, 1, 'Image'); link(1, 2, 'Image'); link(2, 3, 'Image'); link(1, 4, 'Image'); link(3, 4, 'Foreground'); link(4, 5, 'Image');
      const cpu = evalCompositor(g, aovs.colour, { aovs });
      const card = gpu.evalCompositorGPU(g, aovs.colour, { aovs });
      const report = gpu.gpuCompositorReport();
      rows.push({ name: [type, w, JSON.stringify(values), mode, wrap].join(' '), ...difference(cpu, card), downloads: report.downloads, gpu: report.gpu.length, failed: report.failed, changed: difference(cpu, aovs.colour).worst });
    }
    void nodeSockets;
    return rows;
  });
  if (process.env.CHECK_VERBOSE) for (const r of out) console.log(`      ${r.name.padEnd(60)} worst ${r.worst.toExponential(1)}, read back ${r.downloads}`);
  // Turned or scaled without smoothing, the places are worked out on the CPU: the one case that reads a picture back.
  const wrong = out.filter((r) => r.bad || r.failed.length || r.gpu !== 3 || r.changed < 0.1 || r.downloads > (/NEAREST/.test(r.name) && !/TRANSLATE/.test(r.name) ? 2 : 1));
  assert(!wrong.length, JSON.stringify(wrong.slice(0, 4)));
});

await test('when pictures outgrow the card their oldest are read back, and nothing is lost', async () => {
  await run(compositorKit);
  const out = await run(() => {
    const { nodes, gpu, pictures, difference } = window.kit;
    const { createNode, evalCompositor } = nodes;
    const aovs = pictures(64, 48);
    const g = { kind: 'COMPOSITOR', nodes: [createNode('CMP_RENDER_LAYERS')], links: [] };
    let last = [g.nodes[0], 'Image'];
    const all = [];
    for (let i = 0; i < 12; i++) { const n = createNode('CMP_BRIGHT', 0, 0, { Bright: i * 0.01 }); g.nodes.push(n); g.links.push({ from: last[0].id, out: last[1], to: n.id, in: 'Image' }); last = [n, 'Image']; all.push(n); }
    // Every one of them is asked for again at the end.
    for (const n of all) { const m = createNode('CMP_MIX', 0, 0, { Fac: 0.3 }); g.nodes.push(m); g.links.push({ from: last[0].id, out: 'Image', to: m.id, in: 'A' }, { from: n.id, out: 'Image', to: m.id, in: 'B' }); last = [m, 'Image']; }
    const end = createNode('CMP_OUTPUT'); g.nodes.push(end); g.links.push({ from: last[0].id, out: 'Image', to: end.id, in: 'Image' });
    const cpu = evalCompositor(g, aovs.colour, null);
    const big = gpu.evalCompositorGPU(g, aovs.colour, null);
    gpu.setCompositorMemory(64 * 48 * 16 * 5);
    const small = gpu.evalCompositorGPU(g, aovs.colour, null);
    const report = gpu.gpuCompositorReport();
    gpu.setCompositorMemory();
    return { big: difference(cpu, big), small: difference(cpu, small), downloads: report.downloads, failed: report.failed };
  });
  assert(out.big.bad === 0 && out.small.bad === 0 && !out.failed.length, JSON.stringify(out));
  assert(out.downloads > 3, `the budget was in use: ${out.downloads}`);
});

await test('muted nodes, reroutes and frames in a compositor tree, in groups too, come out on the card as on the CPU', async () => {
  await run(compositorKit);
  const out = await run(() => {
    const { nodes, gpu, pictures, difference } = window.kit;
    const { createNode, nodeSockets, evalCompositor } = nodes;
    const bend = nodeSockets(createNode('REROUTE'));
    const build = (muted, grouped) => {
      const g = { kind: 'COMPOSITOR', nodes: ['CMP_RENDER_LAYERS', 'CMP_BLUR', 'REROUTE', 'CMP_INVERT', 'REROUTE', 'CMP_EXPOSURE', 'CMP_OUTPUT', 'FRAME'].map((t) => createNode(t, 0, 0, t === 'CMP_BLUR' ? { Size: [4, 4, 0] } : t === 'CMP_EXPOSURE' ? { Exposure: 0.7 } : {})), links: [] };
      for (const n of g.nodes) if (muted.includes(n.type)) n.muted = true;
      const chain = g.nodes.slice(0, 7);
      for (let i = 1; i < chain.length; i++) g.links.push({ from: chain[i - 1].id, out: chain[i - 1].type === 'REROUTE' ? bend.outputs[0].name : 'Image', to: chain[i].id, in: chain[i].type === 'REROUTE' ? bend.inputs[0].name : 'Image' });
      if (grouped) nodes.makeGroup(g, chain.slice(1, 5).map((n) => n.id));
      return g;
    };
    const aovs = pictures(64, 40);
    const work = (muted, grouped = false) => { const g = build(muted, grouped); const b = gpu.evalCompositorGPU(g, aovs.colour, { aovs }); const report = gpu.gpuCompositorReport(); const a = evalCompositor(g, aovs.colour, { aovs }); return { ...difference(a, b), gpu: report.gpu, failed: report.failed, changed: difference(a, aovs.colour).bad }; };
    return [work([]), work(['CMP_INVERT']), work(['CMP_BLUR', 'CMP_INVERT']), work(['CMP_BLUR', 'CMP_INVERT', 'CMP_EXPOSURE']), work(['CMP_INVERT'], true)];
  });
  assert(out.every((o) => o.bad === 0 && !o.failed.length), JSON.stringify(out));
  assert(out.map((o) => o.gpu.length).join() === '3,2,1,0,2', JSON.stringify(out.map((o) => o.gpu)));
  assert(out[0].changed > 1000 && out[3].changed === 0, JSON.stringify(out.map((o) => o.changed)));
});

if (process.env.CHECK_SPEED) {
  await test('speed at 1920x1080', async () => {
    await run(compositorKit);
    const rows = await run(() => {
      const { nodes, gpu, pictures, crypto, single, difference } = window.kit;
      const { NODE_TYPES, evalCompositor, nodeSockets, createNode } = nodes;
      const aovs = pictures(1920, 1080);
      const passes = { aovs, light: crypto(1920, 1080), depth: aovs.depth };
      const out = [];
      for (const type of Object.keys(NODE_TYPES)) {
        if (!type.startsWith('CMP_') || !gpu.GPU_NODES[type]) continue;
        const graph = single(type, {}, nodeSockets(createNode(type)).outputs[0].name);
        gpu.evalCompositorGPU(graph, aovs.colour, passes);
        const t0 = performance.now(); const b = gpu.evalCompositorGPU(graph, aovs.colour, passes);
        const t1 = performance.now(); const a = evalCompositor(graph, aovs.colour, passes);
        const t2 = performance.now(); const d = difference(a, b);
        out.push({ type, gpu: t1 - t0, cpu: t2 - t1, bad: d.bad, worst: d.worst });
      }
      // A tree as one is used: blur, glare, colour, curves, vignette, sharpen.
      const g = { kind: 'COMPOSITOR', nodes: [createNode('CMP_RENDER_LAYERS')], links: [] };
      for (const t of ['CMP_DENOISE', 'CMP_GLARE', 'CMP_COLOR_CORRECTION', 'CMP_CURVES', 'CMP_LENS_DISTORT', 'CMP_VIGNETTE', 'CMP_SHARPEN', 'CMP_OUTPUT']) { const n = createNode(t); const p = g.nodes.at(-1); g.nodes.push(n); g.links.push({ from: p.id, out: 'Image', to: n.id, in: 'Image' }); }
      gpu.evalCompositorGPU(g, aovs.colour, passes);
      const t0 = performance.now(); const b = gpu.evalCompositorGPU(g, aovs.colour, passes);
      const t1 = performance.now(); const a = evalCompositor(g, aovs.colour, passes);
      out.push({ type: 'a tree of 7 nodes', gpu: t1 - t0, cpu: performance.now() - t1, bad: difference(a, b).bad, worst: difference(a, b).worst });
      const gl = document.createElement('canvas').getContext('webgl2');
      return { out, card: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
    });
    console.log(`      ${rows.card}`);
    for (const r of rows.out) console.log(`      ${r.type.padEnd(24)} card ${r.gpu.toFixed(0).padStart(6)} ms  CPU ${r.cpu.toFixed(0).padStart(7)} ms  ${(r.cpu / r.gpu).toFixed(1).padStart(6)}x  off ${r.bad}`);
  });
}

// ─────────────── the real-time renderer
/** Runs in the page: small scenes, the renderer with every shader error shown, and the plain way of drawing to compare with. */
const realtimeKit = async () => {
  if (window.rt) return;
  const [THREE, docs, mesh, nodes, probes, sync, realtime, render, trees] = await Promise.all([import('/node_modules/three/build/three.module.js'), import('/src/core/doc.js'), import('/src/core/mesh.js'), import('/src/core/nodes.js'), import('/src/core/lightprobes.js'), import('/src/ui/sync.js'), import('/src/ui/realtime.js'), import('/src/ui/render.js'), import('/src/ui/realtime-nodes.js')]);
  const { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial } = docs;
  const make = (set = {}) => {
    const doc = createDocument();
    Object.assign(doc.world, { color: [0, 0, 0], strength: 1 }, set.world);
    Object.assign(doc.render, { width: 120, height: 90, percent: 100 }, set.render);
    Object.assign(doc.render.realtime, set.realtime);
    const look = set.eye ?? [0, -8, 3];
    const to = set.target ?? [0, 0, 0.5];
    const d = [0, 1, 2].map((k) => to[k] - look[k]);
    const camera = addObject(doc, { type: 'CAMERA', name: 'Camera', location: look, rotation: [(Math.atan2(Math.hypot(d[0], d[1]), -d[2]) * 180) / Math.PI, 0, (Math.atan2(-d[0], d[1]) * 180) / Math.PI], data: { ...defaultCamera(), ...set.camera } });
    doc.activeCamera = camera.id;
    const material = (values = {}) => { const m = { ...defaultMaterial(), baseColor: [0, 0, 0], specular: 0, ...values }; doc.materials.push(m); return m.id; };
    const add = (shape, values, place = {}) => addObject(doc, { type: 'MESH', name: shape, data: shape === 'plane' ? mesh.planeMesh(2) : shape === 'ball' ? mesh.uvSphereMesh(48, 24, 1) : mesh.cubeMesh(2), materials: [material(values)], ...place });
    const light = (kind, values, place) => addObject(doc, { type: 'LIGHT', name: kind, data: { ...defaultLight(kind), ...values }, ...place });
    const probe = (kind, values, place) => addObject(doc, { type: 'LIGHT_PROBE', name: kind, data: { ...probes.defaultLightProbe(kind), ...values }, ...place });
    return { doc, add, light, probe, material };
  };
  let held = null;
  const renderer = () => {
    if (held) return held;
    held = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: true, preserveDrawingBuffer: true, alpha: true });
    held.outputColorSpace = THREE.LinearSRGBColorSpace;
    held.toneMapping = THREE.NoToneMapping;
    held.shadowMap.enabled = true;
    held.shadowMap.type = THREE.PCFShadowMap;
    return held;
  };
  const size = (doc) => [doc.render.width, doc.render.height];
  /** A picture by the full renderer, whether or not the document would ask for it. */
  const full = (doc, images = {}) => {
    const [width, height] = size(doc);
    const s = new sync.SceneSync();
    s.realtime = new realtime.RealtimeRenderer(renderer());
    try {
      s.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
      s.syncLights(doc, true);
      return s.realtime.picture(doc, s, realtime.renderCamera(doc, width, height), { width, height, images });
    } finally { s.realtime.dispose(); s.dispose(); }
  };
  /** The way it was always drawn. */
  const plain = (doc, images = {}) => {
    const [width, height] = size(doc);
    const r = renderer();
    r.setSize(width, height, false);
    r.shadowMap.autoUpdate = true;
    const s = new sync.SceneSync();
    s.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
    s.syncLights(doc, true);
    s.scene.background = new THREE.Color(...doc.world.color.map((c) => c * doc.world.strength));
    r.setRenderTarget(null);
    r.render(s.scene, realtime.renderCamera(doc, width, height));
    const raw = new Uint8Array(width * height * 4);
    const gl = r.getContext();
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    s.dispose();
    const data = new Float32Array(raw.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width * 4; x++) data[y * width * 4 + x] = raw[(height - 1 - y) * width * 4 + x] / 255;
    return { width, height, data };
  };
  const bake = async (doc, list, images = {}) => {
    const s = new sync.SceneSync();
    s.realtime = new realtime.RealtimeRenderer(renderer());
    try {
      s.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
      s.syncLights(doc, true);
      const made = await s.realtime.bake(doc, s, list, images);
      for (const o of list) o.data.bake = probes.packBake(made.get(o.id));
      return made;
    } finally { s.realtime.dispose(); s.dispose(); }
  };
  /** Where a world place is in the picture. */
  const where = (doc, p) => { const [w, h] = size(doc); const v = new THREE.Vector3(...p).applyMatrix4(realtime.renderCamera(doc, w, h).matrixWorldInverse).applyMatrix4(realtime.renderCamera(doc, w, h).projectionMatrix); return [Math.floor(((v.x + 1) / 2) * w), Math.floor(((1 - v.y) / 2) * h)]; };
  const at = (img, [x, y]) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
  /** The colour of the middle of a small square. */
  const mean = (img, [x, y], r = 2) => { const c = [0, 0, 0]; let n = 0; for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { const p = at(img, [i, j]); p.forEach((v, k) => { c[k] += v; }); n++; } return c.map((v) => v / n); };
  const show = (img, scale = 2) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const d = new ImageData(img.width, img.height); for (let i = 0; i < img.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : 255 * Math.max(0, Math.min(1, img.data[i])) ** (1 / 2.2); c.getContext('2d').putImageData(d, 0, 0); const b = document.createElement('canvas'); b.width = c.width * scale; b.height = c.height * scale; const g = b.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, b.width, b.height); return b.toDataURL(); };
  window.rt = { THREE, docs, mesh, nodes, probes, sync, realtime, render, trees, make, full, plain, bake, where, at, mean, show, renderer };
};
const pictureOut = (name, url) => { if (shots && url) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')); } };
const near = (a, b, e) => a.every((x, k) => Math.abs(x - b[k]) <= e);

await test('with everything off a document renders as it always did, to the bit, and the full renderer draws the same', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { docs, render, realtime, plain, full, make, show } = window.rt;
    const doc = docs.createDefaultScene();
    Object.assign(doc.render, { width: 160, height: 120, percent: 100, viewTransform: 'STANDARD', engine: 'REALTIME' });
    const old = structuredClone(doc);
    delete old.render.realtime;
    const s = make({ render: { width: 160, height: 120 }, world: { color: [0.1, 0.2, 0.3] } });
    s.add('plane', { baseColor: [0.7, 0.6, 0.5], roughness: 0.6, specular: 0.5 }, { scale: [5, 5, 1] });
    s.add('cube', { baseColor: [0.8, 0.1, 0.1], roughness: 0.3, specular: 0.5, coat: 0.6 }, { location: [-1.5, 0, 1] });
    s.add('ball', { baseColor: [0.9, 0.7, 0.2], metallic: 1, roughness: 0.4, anisotropic: 0.5, sheen: 0.3 }, { location: [1.5, 0, 1] });
    s.light('SUN', { energy: 2 }, { rotation: [40, 20, 0] }); s.light('SPOT', { energy: 300 }, { location: [0, -3, 6] });
    const [a, b] = [plain(s.doc), full(s.doc)];
    let [worst, off] = [0, 0];
    for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) { const d = Math.abs(a.data[i] - Math.min(1, b.data[i])); worst = Math.max(worst, d); if (d > 2 / 255) off++; }
    const results = [doc, old].map((d) => render.renderRealtime(d, {}).linear);
    const was = plain(doc);
    const same = (x, y) => { let n = 0; x.data.forEach((v, i) => { if (v !== y.data[i]) n++; }); return n; };
    return { wanted: [doc, old].map((d) => realtime.realtimeWanted(d, { rendering: true })), same: results.map((r) => same(r, was)), off: off / (a.data.length * 0.75), worst, shot: show(results[0]), shotOld: show(was) };
  });
  pictureOut('off', out.shot); pictureOut('off-plain', out.shotOld);
  assert(!out.wanted[0] && !out.wanted[1] && out.same.every((n) => n === 0), JSON.stringify({ ...out, shot: 0, shotOld: 0 }));
  assert(out.off < 0.01, `${(out.off * 100).toFixed(2)} % of values differ, worst ${out.worst}`);
});

await test('a red box stands mirrored in a glossy floor, at the mirrored pixels', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, where, mean, show } = window.rt;
    const scene = (realtime) => { const s = make({ realtime }); s.add('plane', { baseColor: [1, 1, 1], metallic: 1, roughness: 0 }, { scale: [6, 6, 1] }); s.add('cube', { emission: [1, 0, 0] }, { location: [0, 0, 1.2], scale: [1, 0.2, 0.8] }); return s.doc; };
    const doc = scene({ reflections: true, thickness: 1 });
    const [on, off] = [full(doc), full(scene({}))];
    const places = [[0, -0.2, 1.2], [-0.7, -0.2, 0.7], [0.7, -0.2, 1.7], [0.6, -0.2, 0.8]];
    return { mirrored: places.map((p) => mean(on, where(doc, [p[0], p[1], -p[2]]), 1)), without: places.map((p) => mean(off, where(doc, [p[0], p[1], -p[2]]), 1)), beside: mean(on, where(doc, [2.2, -0.2, -1.2]), 1), box: mean(on, where(doc, [0, -0.2, 1.2]), 1), shot: show(on) };
  });
  pictureOut('reflection', out.shot);
  assert(out.mirrored.every((c) => c[0] > 0.85 && c[1] < 0.02 && c[2] < 0.02), JSON.stringify(out.mirrored));
  assert(out.without.every((c) => c[0] < 0.02) && out.beside[0] < 0.02 && out.box[0] > 0.98, JSON.stringify({ ...out, shot: 0 }));
});

await test('a traced reflection fades towards the picture edge, ends at the roughest surface asked for, and knows how thick things are', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, where, mean } = window.rt;
    const at = (realtime, rough = 0, more = {}) => {
      const s = make({ realtime: { reflections: true, thickness: 1, ...realtime }, target: [0, 0, 0] });
      s.add('plane', { baseColor: [1, 1, 1], metallic: 1, roughness: rough }, { scale: [6, 6, 1] });
      // A long wall whose mirrored image runs from one side of the picture to the other; or a rod floating in the air before a far wall.
      if (more.rod) { s.add('cube', { emission: [0, 1, 0] }, { location: [0, 0, 1.15], scale: [6, 0.05, 0.15] }); s.add('cube', { emission: [0, 0, 1] }, { location: [0, 5, 3], scale: [9, 0.1, 3.5] }); } else s.add('cube', { emission: [1, 0, 0] }, { location: [0, 0, 1], scale: [9, 0.2, 1] });
      return s.doc;
    };
    const red = (doc, x, z = -1) => mean(full(doc), where(doc, [x, -0.2, z]), 1);
    const reach = (doc) => { const [w] = [doc.render.width]; const [, y] = where(doc, [0, -0.2, -1]); const img = full(doc); return [6, 12, 20, 30, 60].map((x) => window.rt.at(img, [x, y])[0]).concat(w); };
    const rod = (thickness) => { const doc = at({ thickness }, 0, { rod: true }); const img = full(doc); return [0, 1, 2, 3].map((k) => mean(img, where(doc, [-1.5 + k, 4.9, -1]), 1)); };
    return { none: reach(at({ edgeFade: 0 })), fade: reach(at({ edgeFade: 0.3 })), smooth: red(at({ maxRoughness: 0.5 }, 0.2), 0), under: red(at({ maxRoughness: 0.5 }, 0.45), 0), over: red(at({ maxRoughness: 0.5 }, 0.55), 0), allowed: red(at({ maxRoughness: 1 }, 0.55), 0), thick: rod(9), thin: rod(0.5) };
  });
  const { none, fade } = out;
  assert(none.slice(0, 5).every((x) => x > 0.9), `no fade: ${none}`);
  assert(fade[0] < 0.2 && fade[0] < fade[1] && fade[1] < fade[2] && fade[2] < fade[3] && fade[4] > 0.9, `fade: ${fade}`);
  assert(out.smooth[0] > 0.8 && out.under[0] < out.smooth[0] && out.under[0] > 0.02 && out.over[0] < 0.001 && out.allowed[0] > 0.4, JSON.stringify(out));
  // The ray goes on behind the rod: taken for a deep thing the rod stops it, taken for a thin one the wall beyond is found.
  assert(out.thin.every((c) => near(c, [0, 0, 1], 0.1)) && out.thick.every((c) => c[1] > 0.3 && c[2] < 0.02), JSON.stringify([out.thin, out.thick]));
});

await test('a plane probe shows what a mirrored view shows', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, show, where } = window.rt;
    const things = (s, k) => {
      for (const [shape, color, p, size, turn] of [['cube', [1, 0.1, 0], [-1.6, 0.5, 1], [0.5, 0.5, 1], 20], ['ball', [0, 0.9, 0.2], [0.4, -0.4, 0.9], [0.6, 0.6, 0.6], 0], ['cube', [0.1, 0.2, 1], [2, 1, 1.6], [0.4, 0.8, 0.3], -35]]) s.add(shape, { emission: color }, { location: [p[0], p[1], p[2] * k], scale: [size[0], size[1], size[2] * k], rotation: [0, 0, turn] });
      return s;
    };
    const mirror = things(make({ world: { color: [0.1, 0.1, 0.12] } }), 1);
    mirror.add('plane', { baseColor: [1, 1, 1], metallic: 1, roughness: 0 }, { scale: [4, 3, 1] });
    mirror.probe('PLANE', {}, { scale: [4, 3, 1] });
    const through = things(make({ world: { color: [0.1, 0.1, 0.12] } }), -1);
    const [a, b] = [full(mirror.doc), full(through.doc)];
    // Pixels of the floor that nothing stands before: compared a little away from edges, which the two pictures smooth differently.
    const [w, h] = [a.width, a.height];
    const front = full(things(make({ world: { color: [0, 0, 0] } }), 1).doc);
    const left = where(mirror.doc, [-3.8, -2.8, 0]); const back = where(mirror.doc, [0, 2.8, 0]);
    let [worst, off, n, coloured] = [0, 0, 0, 0];
    for (let y = back[1] + 1; y < Math.min(h, left[1]); y++) for (let x = 30; x < w - 30; x++) {
      const i = (y * w + x) * 4;
      if (front.data[i] + front.data[i + 1] + front.data[i + 2] > 0.02) continue;
      let flat = true;
      for (const j of [-4, 4, -w * 4, w * 4]) for (let k = 0; k < 3; k++) if (Math.abs(b.data[i + k] - b.data[i + j + k]) > 0.02) flat = false;
      if (!flat) continue;
      n++;
      if (b.data[i] + b.data[i + 1] + b.data[i + 2] > 0.5) coloured++;
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(a.data[i + k] - b.data[i + k])));
      worst = Math.max(worst, d);
      if (d > 0.03) off++;
    }
    return { worst, off, n, coloured, shots: [show(a), show(b)] };
  });
  pictureOut('mirror', out.shots[0]); pictureOut('mirror-through', out.shots[1]);
  assert(out.n > 1500 && out.coloured > 150, `${out.n} pixels compared, ${out.coloured} of them coloured`);
  assert(out.off / out.n < 0.01, `${out.off} of ${out.n} differ, worst ${out.worst}`);
});

await test('a volume probe bakes the light of a closed room exactly, carries the bounce of a coloured wall, and is saved, freed and baked again', async () => {
  await run(realtimeKit);
  const out = await run(async () => {
    const { make, full, bake, where, mean, probes, docs, show } = window.rt;
    // A glowing room: every point gets π times its glow from every side.
    const room = make({ world: { color: [0, 0, 0] } });
    room.add('cube', { emission: [0.5, 0.25, 0.1] }, { scale: [2, 2, 2] });
    const inside = room.probe('VOLUME', { resolution: [2, 2, 2], bounces: 0 }, { scale: [1, 1, 1] });
    await bake(room.doc, [inside]);
    const glow = probes.probeBake(inside.data);
    const even = [[1, 0, 0], [0, 0, 1], [0, -0.6, 0.8]].map((n) => probes.bakedLight(glow, [1, 0, 1], n));
    const valid = glow.data[3];
    // Under an open sky of one colour, and half under it: a floor below blocks the lower half.
    const open = make({ world: { color: [0.2, 0.4, 0.6] } });
    open.add('plane', {}, { scale: [60, 60, 1] });
    const sky = open.probe('VOLUME', { resolution: [1, 1, 1], bounces: 0, captureSize: 32 }, { location: [0, 0, 1] });
    await bake(open.doc, [sky]);
    const half = [[0, 0, 1], [0, 0, -1], [1, 0, 0]].map((n) => probes.bakedLight(probes.probeBake(sky.data), [0, 0, 0], n)[1]);
    sky.data.captureWorld = false;
    await bake(open.doc, [sky]);
    const dark = probes.bakedLight(probes.probeBake(sky.data), [0, 0, 0], [0, 0, 1])[1];
    // A white floor the sun does not reach, beside a red wall that it does.
    const scene = (bounces) => {
      const s = make({ eye: [0, -7, 4], target: [0, 0, 0] });
      s.add('plane', { baseColor: [0.8, 0.8, 0.8], roughness: 1 }, { scale: [3, 3, 1] });
      s.add('cube', { baseColor: [0.9, 0.05, 0.05], roughness: 1 }, { location: [-2, 0, 1.5], scale: [0.1, 3, 1.5] });
      s.light('SUN', { energy: 4, radius: 0 }, { rotation: [0, 89.5, 0] });
      return { ...s, volume: s.probe('VOLUME', { resolution: [8, 8, 6], bounces, captureSize: 8 }, { location: [0, 0, 1.45], scale: [3, 3, 1.5] }) };
    };
    const one = scene(0);
    const spot = [[-1.3, 0, 0], [1.6, 0, 0]].map((p) => where(one.doc, p));
    const before = full(one.doc);
    await bake(one.doc, [one.volume]);
    const after = full(one.doc);
    const two = scene(2);
    await bake(two.doc, [two.volume]);
    const more = full(two.doc);
    // Back from the floor onto the wall, and from the floor onto what faces down: light of the second bounce.
    const second = [one, two].map((x) => [[[1, 4, 0], [1, 0, 0]], [[2, 4, 0], [0, 0, -1]]].map(([i, n]) => probes.bakedLight(probes.probeBake(x.volume.data), i, n)[0]));
    const again = docs.deserialize(docs.serialize(one.doc));
    const reloaded = full(again);
    const kept = after.data.every((v, i) => Math.abs(v - reloaded.data[i]) < 1e-6);
    const freed = probes.freeBakes(one.doc.objects);
    const gone = full(one.doc);
    return { even, valid, half, dark, before: spot.map((p) => mean(before, p)), after: spot.map((p) => mean(after, p)), second, kept, freed, same: gone.data.every((v, i) => v === before.data[i]), size: JSON.stringify(again.objects.find((o) => o.type === 'LIGHT_PROBE').data).length, shot: show(more) };
  });
  pictureOut('bounce', out.shot);
  const PI = Math.PI;
  assert(out.even.every((c) => near(c, [0.5 * PI, 0.25 * PI, 0.1 * PI], 0.01)) && out.valid === 0, JSON.stringify(out.even));
  assert(Math.abs(out.half[0] - 0.4 * PI) < 0.05 && Math.abs(out.half[1]) < 0.05 && Math.abs(out.half[2] - 0.2 * PI) < 0.05 && out.dark < 1e-3, JSON.stringify([out.half, out.dark]));
  const [by, far] = out.after.map((c, i) => c.map((v, k) => v - out.before[i][k]));
  assert(by[0] > 0.05 && by[0] > 8 * by[1] && by[0] > 1.8 * far[0], JSON.stringify(out));
  assert(out.second[0][0] < 0.01 && out.second[1][0] > 0.05 && out.second[1][1] > 1.5 * out.second[0][1] && out.kept && out.freed === 1 && out.same, JSON.stringify({ ...out, shot: 0 }));
});

await test('a sphere probe is seen where the trace finds nothing, with its influence, falloff and parallax; beyond it the world', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, where, mean, show } = window.rt;
    // A mirror floor in a room whose far wall is half green, half blue, above the picture: no trace can reach it.
    const scene = (set = {}, probe = {}, place = {}) => {
      const s = make({ eye: [0, -3, 1.5], target: [0, 0, 0.2], camera: { lens: 50 }, world: { color: [0.3, 0.3, 0] }, realtime: { reflections: true, thickness: 1, probeResolution: 256, ...set } });
      s.add('plane', { baseColor: [1, 1, 1], metallic: 1, roughness: 0.04 }, { scale: [4, 4, 1] });
      s.add('cube', { emission: [0, 1, 0] }, { location: [-2, 4.1, 4], scale: [2, 0.1, 4] });
      s.add('cube', { emission: [0, 0, 1] }, { location: [2, 4.1, 4], scale: [2, 0.1, 4] });
      if (probe) s.probe('SPHERE', { influence: 'BOX', distance: 1, falloff: 0, ...probe }, { location: [1, 0, 1], scale: [5, 4, 4], ...place });
      return s.doc;
    };
    const look = (doc, p) => mean(full(doc), where(doc, p), 1);
    // The floor at (x, 0) mirrors the wall at (x · 7.1 / 3, 4) in the parallax of this camera: green left of the middle, blue right of it.
    const places = [[-0.15, 0, 0], [0.15, 0, 0]];
    const boxed = scene();
    const far = scene({}, { customParallax: true, parallax: 'ELLIPSOID', parallaxDistance: 1000 });
    const inside = scene({}, {}, { scale: [0.5, 4, 4], location: [-0.5, 0, 1] });
    const soft = scene({}, { falloff: 1 }, { location: [0, 0, 0.5], scale: [1, 4, 4] });
    return {
      boxed: places.map((p) => look(boxed, p)), far: places.map((p) => look(far, p)), none: places.map((p) => look(scene({}, null), p)), off: places.map((p) => look(scene({ reflections: false }, null), p)),
      inside: places.map((p) => look(inside, p)), half: look(scene({}, { intensity: 0.5 }), places[0]), soft: [0, 0.25, 0.5].map((x) => look(soft, [x, 0, 0])), shot: show(full(boxed)),
    };
  });
  pictureOut('probe', out.shot);
  const [green, blue, world] = [[0, 1, 0], [0, 0, 1], [0.3, 0.3, 0]];
  assert(near(out.boxed[0], green, 0.12) && near(out.boxed[1], blue, 0.12), `corrected: ${JSON.stringify(out.boxed)}`);
  assert(near(out.far[0], blue, 0.12), `uncorrected looks from the probe's own place: ${JSON.stringify(out.far)}`);
  assert(out.none.every((c) => near(c, world, 0.03)) && out.off.every((c) => near(c, [0, 0, 0], 0.01)), JSON.stringify([out.none, out.off]));
  assert(near(out.inside[0], green, 0.12) && near(out.inside[1], world, 0.03), `influence: ${JSON.stringify(out.inside)}`);
  assert(near(out.half, [0, 0.5, 0], 0.07), `intensity: ${out.half}`);
  const blueOf = out.soft.map((c) => c[2]);
  assert(blueOf[1] > blueOf[2] + 0.1 && blueOf[2] > 0.3, `falloff: ${JSON.stringify(out.soft)}`);
});

await test('corners grow dark, small things get contact shadows, and lights with a size throw soft ones', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, where, mean, show } = window.rt;
    const corner = (realtime) => { const s = make({ realtime: { worldLight: true, ...realtime }, world: { color: [1, 1, 1] } }); s.add('plane', { baseColor: [0.5, 0.5, 0.5], roughness: 1 }, { scale: [6, 6, 1] }); s.add('cube', { baseColor: [0.5, 0.5, 0.5], roughness: 1 }, { location: [0, 2, 1.5], scale: [4, 0.2, 1.5] }); return s.doc; };
    const [lit, dark, weak] = [corner({}), corner({ ambientOcclusion: true, aoDistance: 2, samples: 8 }), corner({ ambientOcclusion: true, aoDistance: 2, aoStrength: 0.3, samples: 8 })].map((d) => [[0, 1.72, 0], [0, 1.2, 0], [0, -3, 0]].map((p) => mean(full(d), where(d, p), 1)[1]));
    // A thin sheet just above the floor, too near for the shadow map's bias.
    const contact = (on) => { const s = make({ realtime: { contactShadows: on, contactDistance: 0.4, contactThickness: 0.5 }, eye: [0, -3, 1.2], target: [0, 0, 0] }); s.add('plane', { baseColor: [0.8, 0.8, 0.8], roughness: 1 }, { scale: [6, 6, 1] }); s.add('cube', { baseColor: [0.8, 0, 0] }, { location: [0, 0, 0.08], scale: [0.6, 0.02, 0.08] }); s.light('SUN', { castShadow: false, energy: 3 }, { rotation: [-45, 0, 0] }); return s.doc; };
    const [none, some] = [false, true].map((on) => { const d = contact(on); const img = full(d); return [[0, -0.07, 0], [0, -0.8, 0]].map((p) => mean(img, where(d, p), 0)[1]); });
    const shadow = (realtime, radius) => { const s = make({ realtime: { samples: 48, ...realtime }, eye: [0, -0.1, 9], target: [0, 0, 0] }); s.add('plane', { baseColor: [0.8, 0.8, 0.8], roughness: 1 }, { scale: [6, 6, 1] }); s.add('cube', { baseColor: [0.8, 0.8, 0.8] }, { location: [-2, 0, 2], scale: [1.5, 3, 0.05] }); s.light('POINT', { energy: 800, radius }, { location: [-1.5, 0, 5] }); const d = s.doc; const img = full(d); const [x0, y] = where(d, [-0.4, 0, 0]); const [x1] = where(d, [1.6, 0, 0]); return Array.from({ length: x1 - x0 }, (_, i) => window.rt.at(img, [x0 + i, y])[1]); };
    const width = (line) => { const top = Math.max(...line); return line.filter((v) => v > 0.1 * top && v < 0.8 * top).length; };
    return { lit, dark, weak, none, some, hard: width(shadow({}, 0)), soft: width(shadow({}, 0.6)), kept: width(shadow({ softShadows: false }, 0.6)), shot: show(full(corner({ ambientOcclusion: true, aoDistance: 2, samples: 8 }))), shot2: show(full(contact(true))) };
  });
  pictureOut('corner', out.shot); pictureOut('contact', out.shot2);
  assert(out.lit.every((v) => Math.abs(v - 0.5) < 0.02), `the world lights evenly: ${out.lit}`);
  assert(out.dark[0] < 0.36 && out.dark[0] < out.dark[1] && out.dark[1] < out.dark[2] && Math.abs(out.dark[2] - 0.5) < 0.04, `corner: ${out.dark}`);
  assert(out.weak[0] > out.dark[0] + 0.05 && out.weak[0] < out.lit[0] - 0.02, `strength: ${out.weak}`);
  assert(out.none[0] > 0.3 && out.some[0] < 0.05 && Math.abs(out.some[1] - out.none[1]) < 0.02, JSON.stringify([out.none, out.some]));
  assert(out.soft >= out.hard + 4 && out.kept <= out.hard + 1, JSON.stringify([out.hard, out.soft, out.kept]));
});

await test('node trees are worked out at every pixel as the path tracer does, in the world too and in what mirrors show', async () => {
  await run(realtimeKit);
  const out = await run(() => {
    const { make, full, where, at, nodes, realtime, THREE, show } = window.rt;
    const tree = (build) => { const g = nodes.defaultShaderGraph(); const bsdf = g.nodes.find((n) => n.type === 'BSDF_PRINCIPLED'); const add = (type, values) => { const n = nodes.createNode(type, 0, 0, values); g.nodes.push(n); return n; }; build(add, (a, o, b, i) => nodes.addLink(g, a.id, o, b.id, i), bsdf); return g; };
    const s = make({ world: { color: [0, 0, 0] }, realtime: { probeResolution: 64 } });
    const noise = tree((add, link, bsdf) => { bsdf.values['Base Color'] = [0, 0, 0]; bsdf.values.Specular = 0; const place = add('GEOMETRY_INFO'); const tex = add('TEX_NOISE', { Scale: 1.5 }); link(place, 'Position', tex, 'Vector'); link(tex, 'Color', bsdf, 'Emission'); bsdf.values['Emission Strength'] = 1; });
    s.add('cube', { useNodes: true, nodes: noise }, { location: [0, 1, 1.2], scale: [2, 0.5, 1.2] });
    s.add('plane', { baseColor: [1, 1, 1], metallic: 1, roughness: 0 }, { scale: [4, 4, 1] });
    s.probe('PLANE', {}, { scale: [4, 4, 1] });
    s.doc.world.useNodes = true;
    s.doc.world.nodes = (() => { const g = nodes.defaultWorldGraph(); const bg = g.nodes.find((n) => n.type === 'BACKGROUND'); const c = nodes.createNode('TEX_COORD'); const ramp = nodes.createNode('SEPARATE_XYZ'); g.nodes.push(c, ramp); nodes.addLink(g, c.id, 'Generated', ramp.id, 'Vector'); nodes.addLink(g, ramp.id, 'Z', bg.id, 'Strength'); bg.values.Color = [0.2, 0.6, 1]; return g; })();
    const a = full(s.doc);
    const camera = realtime.renderCamera(s.doc, a.width, a.height);
    const expect = (p) => nodes.evalShader(noise, { uv: [0, 0], position: p, normal: [0, -1, 0], images: {} }).emission;
    // Where the ray through a pixel's middle meets the box's front, so that both ask about the same place.
    const ray = ([x, y]) => new THREE.Vector3(((x + 0.5) / a.width) * 2 - 1, 1 - ((y + 0.5) / a.height) * 2, 0.5).unproject(camera).sub(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)).normalize();
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const meet = (px, mirrored) => { const d = ray(px); if (mirrored) d.z = -d.z; const o = mirrored ? new THREE.Vector3(eye.x, eye.y, -eye.z) : eye; const t = (0.5 - o.y) / d.y; return [o.x + d.x * t, 0.5, o.z + d.z * t]; };
    const front = [], mirror = [];
    for (let i = 0; i < 40; i++) {
      const p = [-1.8 + (3.6 * i) / 39, 0.5, 0.3 + 1.8 * ((i * 0.618) % 1)];
      const px = where(s.doc, p); front.push([at(a, px), expect(meet(px, false))]);
      const q = where(s.doc, [p[0], p[1], -p[2]]); const m = meet(q, true); if (m[2] > 0.05) mirror.push([at(a, q), expect(m)]);
    }
    const sky = [[5, 3], [60, 2], [110, 8]].map((px) => { const d = ray(px); const { z } = d; return [at(a, px), [0.2 * z, 0.6 * z, z]]; });
    // Roughness that changes over a surface, which used to be one number.
    const r = make({ eye: [0, -0.1, 6], target: [0, 0, 0] });
    const checker = tree((add, link, bsdf) => { const c = add('TEX_CHECKER', { Scale: 4, Color1: [0.05, 0.05, 0.05], Color2: [1, 1, 1] }); const uv = add('TEX_COORD'); link(uv, 'UV', c, 'Vector'); link(c, 'Fac', bsdf, 'Roughness'); bsdf.values.Metallic = 1; bsdf.values['Base Color'] = [1, 1, 1]; });
    r.add('plane', { useNodes: true, nodes: checker }, { scale: [2, 2, 1] });
    r.light('SUN', { energy: 3 }, { rotation: [50, 0, 0] });
    const rough = full(r.doc);
    r.doc.render.realtime.nodeDetail = 'BAKED';
    const flat = full(r.doc);
    const spread = (img) => [[0.5, 0.5, 0], [1.5, 0.5, 0], [-0.5, 0.5, 0], [0.5, -0.5, 0]].map((p) => window.rt.mean(img, where(r.doc, p), 1)[0]);
    const off = (list) => Math.max(...list.map(([x, y]) => Math.max(...x.map((v, k) => Math.abs(Math.max(0, v) - Math.max(0, y[k]))))));
    return { front: off(front), mirror: off(mirror), mirrored: mirror.length, sky: off(sky), rough: spread(rough), flat: spread(flat), varied: [noise, checker, nodes.defaultShaderGraph()].map((g) => window.rt.trees.isVaried(g)), shot: show(a), shot2: show(rough) };
  });
  pictureOut('nodes', out.shot); pictureOut('rough', out.shot2);
  assert(out.front < 0.01, `the box: off by ${out.front}`);
  assert(out.mirrored > 15 && out.mirror < 0.03, `its mirror image: off by ${out.mirror} at ${out.mirrored}`);
  assert(out.sky < 0.01, `the sky: off by ${out.sky}`);
  const [lo, hi] = [Math.min(...out.rough), Math.max(...out.rough)];
  assert(hi > 0.1 && lo < 0.1 * hi && Math.max(...out.flat) - Math.min(...out.flat) < 0.02, JSON.stringify([out.rough, out.flat]));
  assert(out.varied.join() === 'true,true,false', String(out.varied));
});


if (process.env.CHECK_SPEED) {
  await test('speed of a real-time render at 1920x1080', async () => {
    await run(realtimeKit);
    const rows = await run(() => {
      const { make, full, nodes } = window.rt;
      const scene = (realtime, varied = false) => {
        const s = make({ world: { color: [0.1, 0.1, 0.1] }, realtime, render: { width: 1920, height: 1080 } });
        const g = nodes.defaultShaderGraph(); const tex = nodes.createNode('TEX_NOISE', 0, 0, { Scale: 3 }); g.nodes.push(tex); nodes.addLink(g, tex.id, 'Color', g.nodes.find((n) => n.type === 'BSDF_PRINCIPLED').id, 'Base Color');
        s.add('plane', { baseColor: [0.8, 0.8, 0.8], roughness: 0.15 }, { scale: [8, 8, 1] });
        for (let i = 0; i < 12; i++) s.add(i % 2 ? 'ball' : 'cube', varied ? { useNodes: true, nodes: g } : { baseColor: [0.8, 0.3, 0.1] }, { location: [(i % 4) * 2 - 3, Math.floor(i / 4) * 2, 0.7], scale: [0.7, 0.7, 0.7] });
        s.light('POINT', { energy: 600, radius: 0.3 }, { location: [3, -3, 6] });
        return s.doc;
      };
      const all = { reflections: true, ambientOcclusion: true, contactShadows: true };
      const time = (doc) => { full(doc); const t0 = performance.now(); full(doc); return Math.round(performance.now() - t0); };
      return { 'everything off': time(scene({})), 'reflections, occlusion, contact shadows': time(scene(all)), 'the same, 16 samples': time(scene({ ...all, samples: 16 })), 'the same, 1 sample, 12 objects with a node tree': time(scene(all, true)) };
    });
    for (const [what, ms] of Object.entries(rows)) console.log(`      ${what.padEnd(50)} ${String(ms).padStart(6)} ms`);
  });
}

// ─────────────── in the app itself, through its menus and panels
const frame = () => cdp.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
const place = (selector) => cdp.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
const press = async (id) => { const p = await waitFor(() => place(`[data-testid="${id}"]`), 60000); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p }); await frame(); await cdp.click(p.x, p.y); await frame(); };
const choose = async (id, value) => { await waitFor(() => place(`select[data-testid="${id}"]`), 60000); await cdp.evaluate(`(() => { const s = document.querySelector('select[data-testid="${id}"]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await frame(); };
const type = async (id, value) => { await press(id); await cdp.evaluate(`(() => { const i = document.querySelector('[data-testid="${id}"]'); const f = i.matches('input') ? i : i.querySelector('input'); f.focus(); f.value = ${JSON.stringify(String(value))}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); f.blur(); })()`); await frame(); };
const open = async (panel) => { const closed = await waitFor(() => cdp.evaluate(`document.querySelector('[data-panel="${panel}"]')?.className`), 60000); if (closed.includes('closed')) { const p = await place(`[data-panel="${panel}"] > .panel-head .panel-title`); await cdp.click(p.x, p.y); await frame(); } };
const active = (expr) => cdp.evaluate(`(() => { const app = window.__my3d; const doc = app.doc; const o = doc.objects.find((x) => x.id === doc.activeId); return ${expr}; })()`);
const startApp = async () => {
  if (await cdp.evaluate('Boolean(window.__my3d?.replaceDocument)')) return;
  await cdp.evaluate('localStorage.setItem("my3d.settings", JSON.stringify({ language: "en", showStart: false, askTutorial: false }))');
  await cdp.send('Page.navigate', { url: server.url });
  await waitFor(() => cdp.evaluate('document.readyState === "complete" && Boolean(window.__my3d?.replaceDocument)'), 60000);
  await frame();
};
const picture = async (name) => { if (shots) await cdp.screenshot(path.join(shots, `${name}.png`)); };
const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

await test('in the app: Add › Light Probe, its panel and lines, a bake with undo, and the light taken away', async () => {
  await startApp();
  const lines = () => active('app.editorsOf("view3d")[0].api.sync.items.get(o.id).group.children.filter((c) => c.isLineSegments).reduce((n, c) => n + c.geometry.attributes.position.count, 0)');
  const seen = {};
  for (const kind of ['SPHERE', 'PLANE', 'VOLUME']) {
    await press('menu-add');
    await press('add-lightprobe');
    await press(`add-lightprobe-${kind}`);
    same(await active('[o.type, o.data.kind]'), ['LIGHT_PROBE', kind], 'added');
    await press('tab-data');
    await open('d-probe');
    seen[kind] = await lines();
    await picture(`app-probe-${kind}`);
  }
  assert(Object.values(seen).every((n) => n >= 8), `drawn: ${JSON.stringify(seen)}`);
  await open('d-probe-bake');
  await type('prop-resolution-0', 3);
  same(await active('o.data.resolution'), [3, 4, 4], 'resolution');
  const label = () => cdp.evaluate('document.querySelector(\'[data-testid="probe-baked"]\').textContent');
  same(await label(), 'Not baked', 'before');
  await press('probe-bake');
  await waitFor(() => active('!app.isBakingProbes() && Boolean(o.data.bake)'), 60000);
  await frame();
  same(await label(), 'Baked: 3 × 4 × 4 points', 'after');
  await picture('app-baked');
  await cdp.evaluate('window.__my3d.undo()');
  same(await active('Boolean(o.data.bake)'), false, 'undo');
  await cdp.evaluate('window.__my3d.redo()');
  same(await active('Boolean(o.data.bake)'), true, 'redo');
  await press('tab-data');
  await press('probe-free');
  same([await active('o.data.bake'), await label()], [null, 'Not baked'], 'freed');
});

await test('in the app: the Real-time Renderer panel changes the Rendered view, node trees sharpen when it rests, and renders go through', async () => {
  await startApp();
  await cdp.evaluate(`(async () => {
    const [docs, nodes, mesh] = await Promise.all([import('/src/core/doc.js'), import('/src/core/nodes.js'), import('/src/core/mesh.js')]);
    const app = window.__my3d;
    const doc = docs.createDefaultScene();
    doc.world.color = [0.02, 0.02, 0.02];
    const add = (values, data, place) => { const m = { ...docs.defaultMaterial(), ...values }; doc.materials.push(m); docs.addObject(doc, { type: 'MESH', name: 'Part', data, materials: [m.id], ...place }); return m; };
    add({ baseColor: [0.9, 0.9, 0.9], roughness: 0.02, metallic: 1 }, mesh.planeMesh(2), { location: [0, 0, -1.01], scale: [5, 5, 1] });
    const graph = nodes.defaultShaderGraph();
    const bsdf = graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    const [info, tex] = [nodes.createNode('GEOMETRY_INFO'), nodes.createNode('TEX_NOISE', 0, 0, { Scale: 3 })];
    graph.nodes.push(info, tex);
    nodes.addLink(graph, info.id, 'Position', tex.id, 'Vector');
    nodes.addLink(graph, tex.id, 'Color', bsdf.id, 'Emission');
    bsdf.values['Emission Strength'] = 1;
    add({ useNodes: true, nodes: graph }, mesh.cubeMesh(2), { location: [3, 0, 0] });
    Object.assign(doc.render, { engine: 'REALTIME', width: 160, height: 90, percent: 100 });
    app.replaceDocument(docs.serialize(doc), true);
  })()`);
  await frame();
  await press('tab-render');
  await open('r-realtime');
  await press('shading-RENDERED');
  // The canvas as it stands after it has drawn, as numbers.
  const look = () => cdp.evaluate(`new Promise((resolve) => { const app = window.__my3d; const view = app.editorsOf('view3d')[0].api; view.redraw?.(); requestAnimationFrame(() => { const c = document.querySelector('[data-testid="gl-canvas"]'); const s = document.createElement('canvas'); s.width = 160; s.height = 100; const g = s.getContext('2d'); g.drawImage(c, 0, 0, 160, 100); resolve([...g.getImageData(0, 0, 160, 100).data]); }); })`);
  const apart = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 12 ? 1 : 0), 0);
  await new Promise((r) => setTimeout(r, 2500));
  const sharp = await look();
  await picture('app-nodes');
  await choose('prop-nodeDetail', 'BAKED');
  await new Promise((r) => setTimeout(r, 400));
  const coarse = await look();
  await picture('app-nodes-baked');
  await press('prop-reflections');
  same(await active('doc.render.realtime.reflections'), true, 'set');
  await type('rt-thickness', 3);
  same(await active('doc.render.realtime.thickness'), 3, 'thickness');
  await press('prop-ambientOcclusion');
  await press('prop-contactShadows');
  await new Promise((r) => setTimeout(r, 400));
  const mirrored = await look();
  await picture('app-reflections');
  assert(apart(sharp, coarse) > 100, `node detail shows: ${apart(sharp, coarse)}`);
  assert(apart(coarse, mirrored) > 100, `reflections show: ${apart(coarse, mirrored)}`);
  // A render with the bar, then the same with the plain panel: everything off.
  await choose('prop-nodeDetail', 'PIXEL');
  await type('rt-samples', 4);
  await cdp.evaluate('window.__my3d.renderResult = null; window.__my3d.op("render.render")');
  await waitFor(() => active('!app.isRendering() && Boolean(app.renderResult?.linear)'), 90000);
  same(await active('[app.renderResult.width, app.renderResult.height]'), [160, 90], 'size');
  await cdp.evaluate('Object.assign(window.__my3d.doc.render.realtime, { reflections: false, ambientOcclusion: false, contactShadows: false }); window.__first = [...window.__my3d.renderResult.display]; window.__my3d.renderResult = null; window.__my3d.op("render.render")');
  await waitFor(() => active('!app.isRendering() && Boolean(app.renderResult?.linear)'), 90000);
  const differ = await cdp.evaluate('[window.__first.filter((v, i) => Math.abs(v - window.__my3d.renderResult.display[i]) > 12).length, window.__first.length, Math.max(...window.__first), window.__first.reduce((a, b) => a + b, 0), window.__my3d.renderResult.display.reduce((a, b) => a + b, 0)]');
  if (shots) pictureOut('app-render', await cdp.evaluate('(() => { const r = window.__my3d.renderResult; const c = document.createElement("canvas"); c.width = r.width; c.height = r.height * 2; const g = c.getContext("2d"); g.putImageData(new ImageData(Uint8ClampedArray.from(window.__first), r.width, r.height), 0, 0); g.putImageData(new ImageData(Uint8ClampedArray.from(r.display), r.width, r.height), 0, r.height); return c.toDataURL(); })()'));
  assert(differ[0] > 100, `the render has the reflections: ${differ}`);
});

await test('in the app: the compositor gives the same render with Device set to GPU, and the card does the work', async () => {
  await startApp();
  await cdp.evaluate(`(async () => {
    const [docs, nodes] = await Promise.all([import('/src/core/doc.js'), import('/src/core/nodes.js')]);
    const app = window.__my3d;
    const doc = docs.createDefaultScene();
    const g = { kind: 'COMPOSITOR', nodes: [], links: [] };
    const chain = ['CMP_RENDER_LAYERS', 'CMP_BLUR', 'CMP_BRIGHT', 'CMP_HSV', 'CMP_GLARE', 'CMP_OUTPUT'].map((type) => { const n = nodes.createNode(type, 0, 0, type === 'CMP_BLUR' ? { Size: [4, 4, 0] } : {}); g.nodes.push(n); return n; });
    for (let i = 1; i < chain.length; i++) g.links.push({ from: chain[i - 1].id, out: 'Image', to: chain[i].id, in: 'Image' });
    Object.assign(doc, { compositor: g, compositorEnabled: true });
    Object.assign(doc.render, { engine: 'REALTIME', width: 200, height: 120, percent: 100 });
    app.replaceDocument(docs.serialize(doc), true);
  })()`);
  await frame();
  const render = async () => { await cdp.evaluate('window.__my3d.renderResult = null; window.__my3d.op("render.render")'); await waitFor(() => active('!app.isRendering() && Boolean(app.renderResult?.linear)'), 60000); };
  await press('tab-scene');
  await open('s-compositor');
  await render();
  await cdp.evaluate('window.__cpu = Float32Array.from(window.__my3d.renderResult.linear.data)');
  await choose('prop-compositorDevice', 'GPU');
  same(await active('doc.render.compositorDevice'), 'GPU', 'device');
  await render();
  const out = await cdp.evaluate('import("/src/ui/gpucomp.js").then((m) => { const r = window.__my3d.renderResult.linear.data; let worst = 0; for (let i = 0; i < r.length; i++) worst = Math.max(worst, Math.abs(r[i] - window.__cpu[i])); return { worst, n: r.length, report: m.gpuCompositorReport(), spread: Math.max(...window.__cpu) }; })');
  await picture('app-compositor');
  assert(out.n > 200 * 120 * 3 - 1 && out.worst <= 1 / 255 && out.spread > 0.1, JSON.stringify(out));
  assert(out.report.gpu.length >= 3 && !out.report.failed.length, `on the card: ${JSON.stringify(out.report)}`);
});

const failed = results.filter((r) => !r.ok).length;
console.log(`Realtime: ${results.length - failed} passed, ${failed} failed`);
stop();
server.stop();
void shots;
setTimeout(() => process.exit(failed ? 1 : 0), 1800);
