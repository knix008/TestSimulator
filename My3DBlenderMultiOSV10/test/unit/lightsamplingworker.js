// Draws a room of raysroom.js small and with many samples beside the test that asks for it: [name, samples] → its mean brightness.
import { parentPort } from 'node:worker_threads';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { roomOf } from './raysroom.js';

parentPort?.on('message', ([name, samples]) => {
  const { doc } = roomOf(name);
  Object.assign(doc.render, { width: 24, height: 16 });
  const d = renderImage(buildRenderScene(doc, {}), { samples }).data;
  let sum = 0;
  for (let i = 0; i < d.length; i++) if (i % 4 !== 3) sum += d[i];
  parentPort.postMessage([name, sum / (d.length * 0.75)]);
});
