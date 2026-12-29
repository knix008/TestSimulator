// `npm run samples`: builds the plain examples in samples/ — five pictures and
// a 3D file in every format the app saves, made here from three.js primitives
// (scripts/sample-scenes.js) — and lists everything in samples/index.json
// (start screen, File menu, tutorial).
//
//   samples/images/*.png        transparent pictures of the objects (1024 px)
//   samples/models/*            robot.glb, shapes.gltf, mug.obj (+ .mtl),
//                               pawn.stl, tree.ply, toy-car.usdz
//
// The 40 examples made with the app (samples/images/*.webp, results/, videos/)
// come from `npm run samples:make` (make-examples.mjs), which needs an engine.
// Needs the dev server (`npm run dev`).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, hasBrowser } from '../test/e2e/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'samples');
const APP = process.env.APP_URL || 'http://localhost:5197/';

const IMAGES = ['robot', 'mug', 'pawn', 'tree', 'toy-car'];
const MODELS = [
  { scene: 'robot', format: 'glb' },
  { scene: 'shapes', format: 'gltf' },
  { scene: 'mug', format: 'obj' },
  { scene: 'pawn', format: 'stl' },
  { scene: 'tree', format: 'ply' },
  { scene: 'toy-car', format: 'usdz' },
];
// Pictures to convert are at least this many pixels on a side.
export const PICTURE_SIZE = 1024;

// The examples made with the app itself (scripts/examples.json): each has its
// words, the picture drawn from them, the 3D model made from the picture and,
// for `video`, a clip that goes round the model. `npm run samples:make`
// (scripts/make-examples.mjs) remakes them with a ready engine.
export const EXAMPLES = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'examples.json'), 'utf8'));
export const picturePath = (e) => `images/${e.id}.webp`;
export const resultPath = (e) => `results/${e.id}.glb`;
export const videoPath = (e) => `videos/${e.id}.mp4`;

const NAMES = {
  robot: ['로봇', 'Robot'], mug: ['머그컵', 'Mug'], pawn: ['체스 폰', 'Chess pawn'], tree: ['나무', 'Tree'],
  'toy-car': ['장난감 자동차', 'Toy car'], shapes: ['도형 모음', 'Shapes'],
};

const write = (rel, data) => {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
  console.log(`[samples] ${rel} (${(fs.statSync(p).size / 1024).toFixed(0)} KB)`);
};
const fromB64 = (b64) => Buffer.from(b64, 'base64');

// An MTL for an OBJ written by OBJExporter (which writes no materials):
// one material per mesh, with the mesh's colour.
function mtlFor(colors) {
  return colors.map((c, i) => `newmtl m${i}\nKd ${c.map((n) => n.toFixed(4)).join(' ')}\nKa 0 0 0\nKs 0.1 0.1 0.1\nNs 30\n`).join('\n');
}

async function main() {
  if (!hasBrowser()) throw new Error('No Edge / Chrome found (set CHROME_PATH).');
  const b = await launch({ port: 9591 });
  const index = { results: [], images: [], videos: [], models: [] };
  try {
    await b.goto(APP);
    for (const name of IMAGES) {
      const url = await b.eval(`(async () => {
        const { SCENES, renderPhoto } = await import('/scripts/sample-scenes.js');
        return renderPhoto(SCENES[${JSON.stringify(name)}](), ${PICTURE_SIZE});
      })()`);
      write(`images/${name}.png`, fromB64(url.split(',')[1]));
      index.images.push({ file: `images/${name}.png`, ko: NAMES[name][0], en: NAMES[name][1] });
    }
    for (const { scene, format } of MODELS) {
      const res = await b.eval(`(async () => {
        const { SCENES } = await import('/scripts/sample-scenes.js');
        const f = await import('/src/lib/formats.js');
        const obj = SCENES[${JSON.stringify(scene)}]();
        obj.updateMatrixWorld(true);
        let bytes = await f.exportModel(obj, ${JSON.stringify(format)});
        let colors = [];
        if (${JSON.stringify(format)} === 'obj') {
          // OBJExporter writes plain geometry; add mtllib / usemtl per mesh.
          let text = new TextDecoder().decode(bytes);
          let i = 0;
          obj.traverse((o) => { if (o.isMesh) colors.push(o.material.color.toArray()); });
          text = 'mtllib ${scene}.mtl\\n' + text.replace(/^o (.*)$/gm, (m) => m + '\\nusemtl m' + (i++));
          bytes = new TextEncoder().encode(text);
        }
        let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
        return { b64: btoa(s), colors };
      })()`);
      const file = `models/${scene}.${format}`;
      write(file, fromB64(res.b64));
      const entry = { file, ko: NAMES[scene][0], en: NAMES[scene][1], format };
      if (format === 'obj') {
        write(`models/${scene}.mtl`, mtlFor(res.colors));
        entry.files = [`models/${scene}.mtl`];
      }
      index.models.push(entry);
    }
  } finally {
    b.close();
  }

  write('index.json', `${JSON.stringify(index, null, 2)}\n`);
  const { updateIndex } = await import('./update-sample-index.mjs');
  updateIndex();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`[samples] ${err.message}`); process.exit(1); });
}
