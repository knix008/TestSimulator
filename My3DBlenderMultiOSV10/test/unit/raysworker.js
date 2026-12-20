// Draws rooms of raysroom.js beside the test that asks for them: [name, samples] → means over blocks.
import { parentPort } from 'node:worker_threads';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { blocksOf, roomOf } from './raysroom.js';

parentPort?.on('message', ([name, samples]) => parentPort.postMessage([name, blocksOf(renderImage(buildRenderScene(roomOf(name).doc, {}), { samples }))]));
