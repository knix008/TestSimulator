// `npm run samples:make`: makes the examples of scripts/examples.json with the
// app's own engine — words → picture → 3D model, and a short video that goes
// round the model for the ones marked `video`:
//
//   samples/images/<id>.webp    the picture drawn from the words (1024 px)
//   samples/results/<id>.glb    the 3D model made from it (small textures)
//   samples/videos/<id>.mp4     the camera walks round the model on a table
//   build/example-shots/<id>.png  a picture of the model, for its preview
//
// Files that are there are kept: remove one to make it again.
// Needs a ready engine (ENGINE_URL), the dev server (APP_URL) and, for the
// videos, ffmpeg (FFMPEG).
// EXAMPLES_ONLY=fox,teapot limits it; EXAMPLES_MODEL picks the 3D model.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { launch, hasBrowser } from '../test/e2e/cdp.mjs';
import { EXAMPLES, PICTURE_SIZE, picturePath, resultPath, videoPath } from './make-samples.mjs';
import { shotPath } from './make-sample-thumbs.mjs';
import { updateIndex } from './update-sample-index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'samples');
const APP = process.env.APP_URL || 'http://localhost:5197/';
const ENGINE = process.env.ENGINE_URL || 'http://127.0.0.1:57670';
const MODEL = process.env.EXAMPLES_MODEL || 'trellis2';
const FACES = 16000;
const TEXTURE = 1024;
const only = (process.env.EXAMPLES_ONLY || '').split(',').filter(Boolean);
const list = EXAMPLES.filter((e) => !only.length || only.includes(e.id));
const seedOf = (e) => e.seed ?? 100 + EXAMPLES.indexOf(e);
sharp.cache(false);

const kb = (n) => `${(n / 1024).toFixed(0).padStart(5)} KB`;
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`[examples] ${path.relative(root, file).replace(/\\/g, '/').padEnd(38)} ${kb(data.length)}`);
}

async function request(url, init) {
  const r = await fetch(`${ENGINE}/api${url}`, init);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r;
}

// Waits for a job and returns its named result file.
async function finish(id, file) {
  for (;;) {
    await new Promise((res) => { setTimeout(res, 500); });
    const j = await (await request(`/jobs/${id}`)).json();
    if (j.state === 'done') return Buffer.from(await (await request(`/jobs/${id}/${file}`)).arrayBuffer());
    if (j.state === 'failed' || j.state === 'cancelled') throw new Error(j.error || j.state);
  }
}

async function drawPicture(e) {
  const body = JSON.stringify({ kind: 'image', inputs: [], options: { prompt: e.pen, style: e.style, pose: e.pose || 'none', seed: seedOf(e) } });
  const { id } = await (await request('/tasks', { method: 'POST', body })).json();
  return sharp(await finish(id, 'image-1.png')).resize(PICTURE_SIZE, PICTURE_SIZE).webp({ quality: 88 }).toBuffer();
}

async function makeModel(e, picture) {
  const q = new URLSearchParams({ model: MODEL, name: `${e.id}.webp`, faceLimit: FACES, textureResolution: TEXTURE, metal: e.metal || 'correct', seed: e.modelSeed ?? 42 });
  const { id } = await (await request(`/jobs?${q}`, { method: 'POST', body: picture })).json();
  return smallGlb(await finish(id, 'result.glb'));
}

// The same GLB with its textures as JPEG, no larger than TEXTURE.
export async function smallGlb(glb) {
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
      data = await sharp(data).removeAlpha().resize(TEXTURE, TEXTURE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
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
async function film(page, e) {
  const count = 288;
  const file = path.join(root, 'build', `orbit-${e.id}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const glb = fs.readFileSync(path.join(OUT, resultPath(e))).toString('base64');
  await page.eval(`(async () => {
    const m = await import('/scripts/sample-scenes.js');
    window.__orbit = m.orbit(await m.loadGlb(Uint8Array.from(atob('${glb}'), (c) => c.charCodeAt(0))), 720);
    return true;
  })()`);
  const ffmpeg = spawn(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'mjpeg', '-r', '24', '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-preset', 'slow', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  const ended = new Promise((resolve, reject) => {
    ffmpeg.on('error', (err) => reject(new Error(`ffmpeg is needed for the example videos (${err.message})`)));
    ffmpeg.on('close', (code) => (code ? reject(new Error(`ffmpeg ended with ${code}`)) : resolve()));
  });
  ended.catch(() => {});
  ffmpeg.stdin.on('error', () => {});
  for (let i = 0; i < count; i += 24) {
    for (const url of await page.eval(`window.__orbit.frames(${i}, ${i + 24}, ${count})`)) ffmpeg.stdin.write(Buffer.from(url.split(',')[1], 'base64'));
  }
  ffmpeg.stdin.end();
  await ended;
  await page.eval('window.__orbit.close(); true');
  const video = fs.readFileSync(file);
  fs.rmSync(file);
  return video;
}

async function main() {
  if (!hasBrowser()) throw new Error('No Edge / Chrome found (set CHROME_PATH).');
  const failed = new Set();
  const each = async (work) => {
    for (const e of list) {
      if (failed.has(e.id)) continue;
      try { await work(e); } catch (err) {
        failed.add(e.id);
        console.error(`[examples] ${e.id}: ${err.message}`);
      }
    }
  };
  // The models first, the browser afterwards: the two would fight over the GPU.
  await each(async (e) => {
    const picture = path.join(OUT, picturePath(e));
    const result = path.join(OUT, resultPath(e));
    if (!fs.existsSync(picture)) write(picture, await drawPicture(e));
    // Another program may hold the graphics memory for a while: wait for it.
    for (let left = 20; !fs.existsSync(result); left--) {
      try { write(result, await makeModel(e, fs.readFileSync(picture))); } catch (err) {
        if (!left || !/GPU memory/.test(err.message)) throw err;
        await new Promise((r) => { setTimeout(r, 15000); });
      }
    }
  });

  const page = await launch({ port: 9592 });
  try {
    await page.goto(APP);
    const once = async (name, e, ...args) => Buffer.from((await page.eval(`(async () => {
      const m = await import('/scripts/sample-scenes.js');
      const bytes = Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(path.join(OUT, resultPath(e))).toString('base64'))}), (c) => c.charCodeAt(0));
      return m.${name}(await m.loadGlb(bytes), ...${JSON.stringify(args)});
    })()`)).split(',')[1], 'base64');
    // A busy computer can drop the browser's graphics for a moment.
    const retry = async (work) => {
      for (let left = 3; ; left--) {
        try { return await work(); } catch (err) {
          if (!left) throw err;
          await new Promise((r) => { setTimeout(r, 2000); });
          await page.goto(APP);
        }
      }
    };
    await each(async (e) => {
      const result = path.join(OUT, resultPath(e));
      const shot = shotPath(resultPath(e));
      if (!fs.existsSync(shot) || fs.statSync(shot).mtimeMs < fs.statSync(result).mtimeMs) write(shot, await retry(() => once('renderPhoto', e, 512)));
      const video = path.join(OUT, videoPath(e));
      if (e.video && !fs.existsSync(video)) write(video, await retry(() => film(page, e)));
    });
  } finally {
    page.close();
  }
  const index = updateIndex();
  console.log(`[examples] ${index.images.length} pictures, ${index.results.length} models, ${index.videos.length} videos${failed.size ? ` — failed: ${[...failed].join(', ')}` : ''}`);
  if (failed.size) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`[examples] ${err.message}`); process.exit(1); });
}
