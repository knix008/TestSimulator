// A denoise worker: runs the network on one strip of the picture, and swaps the rows at its borders with the workers above and below after every step.
import { Arena, Engine, borderRow, buildNet, parseWeights, taskInput, taskOutput } from '../core/denoise.js';
import { runOnCard } from './denoise-gpu.js';

// The networks taken turns with; they share their working memory.
const engines = new Map();
const arena = new Arena();

/** The messages of a port one after the other. */
function reader(port) {
  const waiting = [];
  const came = [];
  port.onmessage = (e) => { const take = waiting.shift(); if (take) take(e.data); else came.push(e.data); };
  return () => new Promise((resolve) => { if (came.length) resolve(came.shift()); else waiting.push(resolve); });
}

async function strip({ job, file, weights, task, x, w, h, from, above, below }) {
  if (weights) engines.set(file, new Engine(buildNet(parseWeights(weights)), arena));
  const engine = engines.get(file);
  const links = [[above, 0, -1], [below, 1, 0]].filter(([port]) => port).map(([port, last, out]) => ({ port, last, out, next: reader(port) }));
  const run = engine.run(taskInput(task, x, 0, w, h), w, h);
  let turn = run.next();
  for (let step = 1; !turn.done; step++) {
    const t = turn.value;
    for (const l of links) { const row = borderRow(engine, t, l.last ? t.h - 1 : 0).slice(); l.port.postMessage(row, [row.buffer]); }
    for (const l of links) borderRow(engine, t, l.last ? t.h : -1).set(await l.next());
    if (!above) self.postMessage({ type: 'step', job, done: step / engine.net.steps.length });
    turn = run.next();
  }
  for (const l of links) l.port.close();
  const out = { width: task.main.width, height: task.main.height, data: new Float32Array(task.main.width * task.main.height * 4) };
  taskOutput(task, turn.value, { x, y: 0, w, h }, from, out);
  self.postMessage({ type: 'done', job, data: out.data }, [out.data.buffer]);
}

const nets = new Map();
/** A whole picture on the graphics card. */
async function whole({ job, file, weights, task }) {
  if (weights) nets.set(file, buildNet(parseWeights(weights)));
  const { out, name } = await runOnCard(task, nets.get(file), (done) => self.postMessage({ type: 'step', job, done }));
  self.postMessage({ type: 'done', job, data: out.data, name }, [out.data.buffer]);
}

self.onmessage = (e) => { (e.data.card ? whole : strip)(e.data).catch((error) => self.postMessage({ type: 'failed', job: e.data.job, message: error.message })); };
