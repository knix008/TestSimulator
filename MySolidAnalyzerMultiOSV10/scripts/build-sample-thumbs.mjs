// Pictures of the examples for the start page: each example opened in the web build (headless Edge), its
// bodies drawn by the 3D view with every condition coloured, saved as public/samples/<id>.webp.
//   node scripts/build-sample-thumbs.mjs [id …]      (no ids: every example)
// Run it after adding or changing an example; the unit tests check that every example has its picture.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLES } from '../src/sim/samples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'samples');
mkdirSync(out, { recursive: true });
const wanted = process.argv.slice(2);
const list = wanted.length ? SAMPLES.filter((s) => wanted.includes(s.id)) : SAMPLES;
if (!list.length) { console.log('no such example'); process.exit(1); }

// The picture is taken once the model's geometry (or its preview mesh) is on screen.
const shoot = (id) => `(async()=>{
  const app = window.__mysolidanalyzer; const a = app.actions; const s = app.state;
  s.dirty = false;
  await a.openSample(${JSON.stringify(id)});
  a.setTab('model');
  a.select({ kind: 'project' });
  const v = app.model.view;
  const sys = s.project.systems[0];
  const bodies = s.project.bodies.filter((b) => !b.tool && !b.suppressed).length;
  for (let i = 0; i < 600; i++) {
    const shown = app.model.shown;
    if (shown?.meshInfo && (v.geo.bodies.length >= bodies || !v.geo.visible)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!app.model.shown?.meshInfo) throw new Error('no geometry for ${id}');
  app.model.paintSetup?.();
  await new Promise((r) => setTimeout(r, 250));
  return v.thumbnail(480, 283, 'image/webp', 0.86);
})()`;

const steps = [
  { eval: `(async()=>{ window.__mysolidanalyzer.actions.updateSettings({ showAllBcs: true, displayStyle: 'shadedEdges', language: 'en' }); return 'ok' })()`, expect: 'ok' },
  ...list.map((s) => ({ name: s.id, eval: shoot(s.id), save: `${s.id}.webp` })),
];
const file = path.join(tmpdir(), `mysolidanalyzer-thumbs-${process.pid}.json`);
writeFileSync(file, JSON.stringify(steps));
const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'smoke-web.mjs'), '--out', out, '--steps', file, '--width', '1400', '--height', '900'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
