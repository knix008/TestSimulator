#!/usr/bin/env node
// `npm run samples:index`: refreshes samples/index.json without a browser —
// lists the examples of scripts/examples.json whose files are there and writes
// models/mug.obj again when it is missing (the repository's root .gitignore
// drops *.obj).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXAMPLES, picturePath, resultPath, videoPath } from './make-samples.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'samples');

export async function writeMugObj() {
  const file = path.join(OUT, 'models', 'mug.obj');
  const { SCENES } = await import('./sample-scenes.js');
  const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
  const obj = SCENES.mug();
  obj.updateMatrixWorld(true);
  let i = 0;
  const text = `mtllib mug.mtl\n${new OBJExporter().parse(obj).replace(/^o (.*)$/gm, (m) => `${m}\nusemtl m${i++}`)}`;
  fs.writeFileSync(file, text);
  return file;
}

export function updateIndex() {
  const p = path.join(OUT, 'index.json');
  const old = JSON.parse(fs.readFileSync(p, 'utf8'));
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
  fs.writeFileSync(p, `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mug = path.join(OUT, 'models', 'mug.obj');
  if (!fs.existsSync(mug)) console.log(`[samples] wrote ${path.relative(root, await writeMugObj())}`);
  const index = updateIndex();
  console.log(`[samples] index.json: ${index.images.length} pictures, ${index.models.length} 3D files, ${index.results.length} results, ${index.videos.length} videos`);
}
