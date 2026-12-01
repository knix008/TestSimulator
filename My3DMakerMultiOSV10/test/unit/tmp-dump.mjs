import { writeFileSync } from 'node:fs';
import { buildSample } from '../../src/sim/samples.js';
import { buildJob } from '../../src/sim/project.js';
const p = buildSample(process.argv[2], 'en');
writeFileSync(process.argv[3], JSON.stringify(buildJob(p, p.systems[0])));
