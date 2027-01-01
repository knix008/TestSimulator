// The examples made with the app itself (examples.json): each has its words, the picture drawn from
// them, the 3D model made from the picture and, for `video`, a clip that goes round the model.
// `cargo xtask samples make` (../jobs/samples.js) remakes them with a ready engine.
import fs from 'node:fs';
import path from 'node:path';

export const EXAMPLES = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'xtask', 'page', 'samples', 'examples.json'), 'utf8'));
// Pictures to convert are at least this many pixels on a side.
export const PICTURE_SIZE = 1024;
export const picturePath = (e) => `images/${e.id}.webp`;
export const resultPath = (e) => `results/${e.id}.glb`;
export const videoPath = (e) => `videos/${e.id}.mp4`;
