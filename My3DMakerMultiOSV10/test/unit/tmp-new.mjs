import { buildSample } from '../../src/sim/samples.js';
import { buildJob, outputsOf } from '../../src/sim/project.js';
import { solve } from './wasm-helper.mjs';
const ids = process.argv.slice(2);
for (const id of ids) {
  const p = buildSample(id, 'en');
  const sys = p.systems[0];
  const t = Date.now();
  try {
    const r = solve(buildJob(p, sys));
    const extra = r.modes ? 'f=' + r.modes.slice(0, 4).map((m) => m.frequency.toFixed(1)).join(',') : r.harmonic?.spl ? 'splRange=' + Math.min(...r.harmonic.spl).toFixed(1) + '..' + Math.max(...r.harmonic.spl).toFixed(1) + ' @min ' + r.harmonic.frequencies[r.harmonic.spl.indexOf(Math.min(...r.harmonic.spl))].toFixed(0) : '';
    console.log(id, Date.now() - t, 'ms', JSON.stringify(outputsOf(sys, r)), extra, 'bcs', sys.bcs.length, 'reactions', JSON.stringify((r.reactions ?? []).map((x) => x.force?.map((v) => +v.toFixed(1)))));
  } catch (e) { console.log(id, 'ERROR', e.message ?? e); }
}
