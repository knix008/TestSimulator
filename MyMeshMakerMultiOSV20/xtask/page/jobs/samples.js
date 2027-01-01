// `cargo xtask samples <what>`: the examples in samples/ (drawn in this page) and their list,
// samples/index.json (start screen, File menu, tutorial).
//
//   plain    the five pictures and a 3D file in every format the app saves, made from three.js
//            primitives (../samples/sample-scenes.js)
//              samples/images/*.png   transparent pictures of the objects (1024 px)
//              samples/models/*       robot.glb, shapes.gltf, mug.obj (+ .mtl), pawn.stl, tree.ply, toy-car.usdz
//   make     the 40 examples of ../samples/examples.json with the app's own engine — words → picture →
//            3D model, and a short video that goes round the model for the ones marked `video`:
//              samples/images/<id>.webp     the picture drawn from the words (1024 px)
//              samples/results/<id>.glb     the 3D model made from it (small textures)
//              samples/videos/<id>.mp4      the camera walks round the model on a table (needs ffmpeg, FFMPEG)
//              build/example-shots/<id>.png a picture of the model, for its preview
//            Files that are there are kept: remove one to make it again.
//            EXAMPLES_ONLY=fox,teapot limits it; EXAMPLES_MODEL picks the 3D model.
//   thumbs   small transparent previews of the pictures, for the start screen's Examples card
//   index    the list alone (and models/mug.obj again when it is missing)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EXAMPLES, PICTURE_SIZE, picturePath, resultPath, videoPath } from '../samples/list.js';
import { SCENES, loadGlb, orbit, renderPhoto } from '../samples/sample-scenes.js';
import { exportModel } from '/src/lib/formats.js';

const root = process.cwd();
const OUT = path.join(root, 'samples');
const INDEX = path.join(OUT, 'index.json');
const IMAGES = ['robot', 'mug', 'pawn', 'tree', 'toy-car'];
const MODELS = [
  { scene: 'robot', format: 'glb' },
  { scene: 'shapes', format: 'gltf' },
  { scene: 'mug', format: 'obj' },
  { scene: 'pawn', format: 'stl' },
  { scene: 'tree', format: 'ply' },
  { scene: 'toy-car', format: 'usdz' },
];
const NAMES = {
  robot: ['로봇', 'Robot'], mug: ['머그컵', 'Mug'], pawn: ['체스 폰', 'Chess pawn'], tree: ['나무', 'Tree'],
  'toy-car': ['장난감 자동차', 'Toy car'], shapes: ['도형 모음', 'Shapes'],
};
const FACES = 16000;
const TEXTURE = 1024;
const THUMB = 192;

let log = () => {};
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ofDataUrl = (url) => Buffer.from(url.split(',')[1], 'base64');
const readIndex = () => JSON.parse(fs.readFileSync(INDEX, 'utf8'));
const writeIndex = (index) => fs.writeFileSync(INDEX, `${JSON.stringify(index, null, 2)}\n`);

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  log(`[samples] ${path.relative(root, file).replace(/\\/g, '/').padEnd(40)} ${(fs.statSync(file).size / 1024).toFixed(0).padStart(6)} KB`);
}

// ── Pictures ──
/** A picture file's bytes on a canvas; `fit` is the longest side it may have, `size` the exact square. */
async function canvasOf(bytes, { fit = Infinity, size = 0, opaque = false } = {}) {
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const scale = Math.min(1, fit / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(size || Math.round(bitmap.width * scale), size || Math.round(bitmap.height * scale));
  const g = canvas.getContext('2d', { willReadFrequently: true, alpha: !opaque });
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function encode(canvas, type, quality) {
  const blob = await canvas.convertToBlob({ type, quality });
  if (blob.type !== type) throw new Error(`this browser does not write ${type}`);
  return Buffer.from(await blob.arrayBuffer());
}

// ── plain ──
// An MTL for an OBJ written by OBJExporter (which writes no materials): one material per mesh, with
// the mesh's colour; and the OBJ's lines that name them.
const mtlFor = (colors) => colors.map((c, i) => `newmtl m${i}\nKd ${c.map((n) => n.toFixed(4)).join(' ')}\nKa 0 0 0\nKs 0.1 0.1 0.1\nNs 30\n`).join('\n');
function withMaterials(obj, name) {
  let i = 0;
  return `mtllib ${name}.mtl\n${obj.replace(/^o (.*)$/gm, (m) => `${m}\nusemtl m${i++}`)}`;
}

const sceneOf = (name) => {
  const object = SCENES[name]();
  object.updateMatrixWorld(true);
  return object;
};

async function plain() {
  const index = { results: [], images: [], videos: [], models: [] };
  for (const name of IMAGES) {
    write(path.join(OUT, 'images', `${name}.png`), ofDataUrl(renderPhoto(SCENES[name](), PICTURE_SIZE)));
    index.images.push({ file: `images/${name}.png`, ko: NAMES[name][0], en: NAMES[name][1] });
  }
  for (const { scene, format } of MODELS) {
    const object = sceneOf(scene);
    const bytes = await exportModel(object, format);
    const file = `models/${scene}.${format}`;
    const entry = { file, ko: NAMES[scene][0], en: NAMES[scene][1], format };
    if (format === 'obj') {
      const colors = [];
      object.traverse((o) => { if (o.isMesh) colors.push(o.material.color.toArray()); });
      write(path.join(OUT, file), withMaterials(new TextDecoder().decode(bytes), scene));
      write(path.join(OUT, 'models', `${scene}.mtl`), mtlFor(colors));
      entry.files = [`models/${scene}.mtl`];
    } else write(path.join(OUT, file), bytes);
    index.models.push(entry);
  }
  writeIndex(index);
  updateIndex();
  await thumbs();
}

// ── index ──
function updateIndex() {
  const old = readIndex();
  const has = (rel) => fs.existsSync(path.join(OUT, rel));
  const names = (e) => ({ ko: e.ko, en: e.en });
  const made = EXAMPLES.filter((e) => has(picturePath(e)));
  const index = {
    results: made.filter((e) => has(resultPath(e))).map((e) => ({ file: resultPath(e), ...names(e), image: picturePath(e), format: 'glb', ...(e.rig ? { rig: e.rig } : {}) })),
    images: [
      ...made.map((e) => ({ file: picturePath(e), ...names(e), prompt: { ko: e.pko, en: e.pen }, style: e.style, ...(e.pose ? { pose: e.pose } : {}) })),
      // The plain pictures made from primitives.
      ...old.images.filter((i) => i.file.endsWith('.png') && !i.source && has(i.file)),
    ],
    videos: EXAMPLES.filter((e) => e.video && has(videoPath(e))).map((e) => ({ file: videoPath(e), ...names(e), image: picturePath(e) })),
    models: old.models,
  };
  // The previews already made stay named.
  for (const group of ['results', 'images', 'videos']) {
    for (const e of index[group]) {
      const thumb = old[group].find((o) => o.file === e.file)?.thumb;
      if (thumb && has(thumb)) e.thumb = thumb;
    }
  }
  writeIndex(index);
  return index;
}

async function indexOnly() {
  const mug = path.join(OUT, 'models', 'mug.obj');
  if (!fs.existsSync(mug)) write(mug, withMaterials(new TextDecoder().decode(await exportModel(sceneOf('mug'), 'obj')), 'mug'));
  const index = updateIndex();
  log(`[samples] index.json: ${index.images.length} pictures, ${index.models.length} 3D files, ${index.results.length} results, ${index.videos.length} videos`);
}

// ── thumbs ──
// Makes the edge-connected background of RGBA pixels transparent (soft rim): the colour around the
// edge, as far as it reaches inward from the edge (the same colour inside the object stays).
function removeFlatBackground(data, width, height, tolerance = 26) {
  const px = (i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
  // The background colour: the median of the border pixels.
  const border = [];
  for (let x = 0; x < width; x++) border.push(px(x), px((height - 1) * width + x));
  for (let y = 0; y < height; y++) border.push(px(y * width), px(y * width + width - 1));
  const bg = [0, 1, 2].map((c) => border.map((p) => p[c]).sort((a, b) => a - b)[border.length >> 1]);
  const dist = (i) => Math.hypot(data[i * 4] - bg[0], data[i * 4 + 1] - bg[1], data[i * 4 + 2] - bg[2]);
  // Flood fill from the edge through pixels close to that colour.
  const seen = new Uint8Array(width * height);
  const stack = [];
  const push = (i) => { if (!seen[i] && dist(i) < tolerance * 2) { seen[i] = 1; stack.push(i); } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    const y = (i / width) | 0;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (y > 0) push(i - width);
    if (y < height - 1) push(i + width);
  }
  for (let i = 0; i < width * height; i++) {
    if (!seen[i]) continue;
    // Clearly background → transparent; the rim fades between 1× and 2× the tolerance.
    data[i * 4 + 3] = Math.round(data[i * 4 + 3] * Math.max(0, Math.min(1, (dist(i) - tolerance) / tolerance)));
  }
}

/** A preview, THUMB × THUMB: the object trimmed of empty margins and centred. */
async function makeThumb(bytes) {
  const from = await canvasOf(bytes);
  const { width, height } = from;
  const g = from.getContext('2d');
  const image = g.getImageData(0, 0, width, height);
  const { data } = image;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) { opaque = false; break; }
  if (opaque) {
    removeFlatBackground(data, width, height);
    g.putImageData(image, 0, 0);
  }
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] <= 1) continue;
    const x = i % width;
    const y = (i / width) | 0;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) [x0, y0, x1, y1] = [0, 0, width - 1, height - 1];
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const scale = Math.round(THUMB * 0.9) / Math.max(w, h);
  const to = new OffscreenCanvas(THUMB, THUMB);
  const t = to.getContext('2d');
  t.imageSmoothingQuality = 'high';
  t.drawImage(from, x0, y0, w, h, (THUMB - w * scale) / 2, (THUMB - h * scale) / 2, w * scale, h * scale);
  return encode(to, 'image/webp', 0.86);
}

const thumbPath = (file) => `thumbs/${path.parse(file).name}.webp`;
// Where `make` leaves its pictures of the 3D models (not kept in git).
const shotPath = (file) => path.join(root, 'build', 'example-shots', `${path.parse(file).name}.png`);

async function thumbs() {
  const index = readIndex();
  fs.mkdirSync(path.join(OUT, 'thumbs'), { recursive: true });
  const keep = new Set();
  // Pictures: from the picture. Results and videos: from a picture of the model, when it is there.
  const jobs = [
    ...index.images.map((e) => [e, thumbPath(e.file), path.join(OUT, e.file)]),
    ...index.results.map((e) => [e, thumbPath(e.file).replace('.webp', '-3d.webp'), shotPath(e.file)]),
  ];
  for (const [e, rel, src] of jobs) {
    keep.add(path.basename(rel));
    const dest = path.join(OUT, rel);
    // Remade when the picture is newer than its preview.
    if (fs.existsSync(src) && (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs < fs.statSync(src).mtimeMs)) write(dest, await makeThumb(fs.readFileSync(src)));
    e.thumb = fs.existsSync(dest) ? rel : index.images.find((i) => i.file === e.image)?.thumb;
  }
  for (const e of index.videos) e.thumb = index.results.find((r) => path.parse(r.file).name === path.parse(e.file).name)?.thumb || index.images.find((i) => i.file === e.image)?.thumb;
  for (const n of fs.readdirSync(path.join(OUT, 'thumbs'))) if (!keep.has(n)) fs.rmSync(path.join(OUT, 'thumbs', n));
  writeIndex(index);
  log(`[samples] ${keep.size} previews`);
}

// ── make ──
async function make(engine) {
  const model = process.env.EXAMPLES_MODEL || 'trellis2';
  const only = (process.env.EXAMPLES_ONLY || '').split(',').filter(Boolean);
  const list = EXAMPLES.filter((e) => !only.length || only.includes(e.id));
  const failed = new Set();

  const request = async (url, init) => {
    const r = await fetch(`${engine}/api${url}`, init);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return r;
  };
  // Waits for a job and returns its named result file.
  const finish = async (id, file) => {
    for (;;) {
      await sleep(500);
      const j = await (await request(`/jobs/${id}`)).json();
      if (j.state === 'done') return Buffer.from(await (await request(`/jobs/${id}/${file}`)).arrayBuffer());
      if (j.state === 'failed' || j.state === 'cancelled') throw new Error(j.error || j.state);
    }
  };
  const drawPicture = async (e) => {
    const body = JSON.stringify({ kind: 'image', inputs: [], options: { prompt: e.pen, style: e.style, pose: e.pose || 'none', seed: e.seed ?? 100 + EXAMPLES.indexOf(e) } });
    const { id } = await (await request('/tasks', { method: 'POST', body })).json();
    return encode(await canvasOf(await finish(id, 'image-1.png'), { size: PICTURE_SIZE }), 'image/webp', 0.88);
  };
  const makeModel = async (e, picture) => {
    const q = new URLSearchParams({ model, name: `${e.id}.webp`, faceLimit: FACES, textureResolution: TEXTURE, metal: e.metal || 'correct', seed: e.modelSeed ?? 42 });
    const { id } = await (await request(`/jobs?${q}`, { method: 'POST', body: picture })).json();
    return smallGlb(await finish(id, 'result.glb'));
  };
  const each = async (work) => {
    for (const e of list) {
      if (failed.has(e.id)) continue;
      try { await work(e); } catch (err) {
        failed.add(e.id);
        log(`[samples] ${e.id}: ${err.message}`);
      }
    }
  };

  // The models first, the drawing afterwards: the two would fight over the GPU.
  await each(async (e) => {
    const picture = path.join(OUT, picturePath(e));
    const result = path.join(OUT, resultPath(e));
    if (!fs.existsSync(picture)) write(picture, await drawPicture(e));
    // Another program may hold the graphics memory for a while: wait for it.
    for (let left = 20; !fs.existsSync(result); left--) {
      try { write(result, await makeModel(e, fs.readFileSync(picture))); } catch (err) {
        if (!left || !/GPU memory/.test(err.message)) throw err;
        await sleep(15000);
      }
    }
  });
  // A busy computer can drop the browser's graphics for a moment.
  const retry = async (work) => {
    for (let left = 3; ; left--) {
      try { return await work(); } catch (err) {
        if (!left) throw err;
        await sleep(2000);
      }
    }
  };
  await each(async (e) => {
    const result = path.join(OUT, resultPath(e));
    const shot = shotPath(resultPath(e));
    const glb = () => loadGlb(new Uint8Array(fs.readFileSync(result)));
    if (!fs.existsSync(shot) || fs.statSync(shot).mtimeMs < fs.statSync(result).mtimeMs) write(shot, await retry(async () => ofDataUrl(renderPhoto(await glb(), 512))));
    const video = path.join(OUT, videoPath(e));
    if (e.video && !fs.existsSync(video)) write(video, await retry(async () => film(await glb(), e.id)));
  });
  const index = updateIndex();
  await thumbs();
  log(`[samples] ${index.images.length} pictures, ${index.results.length} models, ${index.videos.length} videos`);
  if (failed.size) throw new Error(`failed: ${[...failed].join(', ')}`);
}

// The same GLB with its textures as JPEG, no larger than TEXTURE.
async function smallGlb(glb) {
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = glb.subarray(20 + jsonLength + 8);
  const images = new Map((json.images || []).filter((i) => i.bufferView !== undefined).map((i) => [i.bufferView, i]));
  const parts = [];
  let offset = 0;
  for (const [n, view] of json.bufferViews.entries()) {
    let data = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const image = images.get(n);
    if (image) {
      data = await encode(await canvasOf(data, { fit: TEXTURE, opaque: true }), 'image/jpeg', 0.86);
      image.mimeType = 'image/jpeg';
    }
    view.byteOffset = offset;
    view.byteLength = data.length;
    const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
    parts.push(data, pad);
    offset += data.length + pad.length;
  }
  json.buffers = [{ byteLength: offset }];
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + offset, 8);
  head.writeUInt32LE(text.length, 12); head.write('JSON', 16);
  const middle = Buffer.alloc(8);
  middle.writeUInt32LE(offset, 0); middle.write('BIN\0', 4);
  return Buffer.concat([head, text, middle, ...parts]);
}

// A 12 second MP4 of the camera going round the model, picture by picture.
async function film(object, id) {
  const count = 288;
  const file = path.join(root, 'build', `orbit-${id}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const camera = orbit(object, 720);
  try {
    const ffmpeg = spawn(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'mjpeg', '-r', '24', '-i', '-',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-preset', 'slow', '-movflags', '+faststart', file], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let said = '';
    ffmpeg.stderr.on('data', (text) => { said += text; });
    const ended = new Promise((resolve, reject) => {
      ffmpeg.on('error', (err) => reject(new Error(`ffmpeg is needed for the example videos (${err.message})`)));
      ffmpeg.on('close', (code) => (code ? reject(new Error(`ffmpeg ended with ${code}: ${said}`)) : resolve()));
    });
    ended.catch(() => {});
    ffmpeg.stdin.on('error', () => {});
    for (let i = 0; i < count; i += 24) {
      // One piece at a time: the pictures must arrive in order.
      const piece = Buffer.concat((await camera.frames(i, i + 24, count)).map(ofDataUrl));
      await new Promise((resolve) => { ffmpeg.stdin.write(piece, resolve); });
    }
    ffmpeg.stdin.end();
    await ended;
  } finally {
    camera.close();
  }
  const video = fs.readFileSync(file);
  fs.rmSync(file);
  return video;
}

export async function run({ what, engine, log: say }) {
  log = say;
  await { plain, index: indexOnly, thumbs, make: () => make(engine) }[what]();
}
