// npm run samples — writes the sample drawings of the start page (src/domain/samples.js) to samples/
// as .svg files (they are also bundled with the desktop app as resources).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLES } from '../src/domain/samples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'samples');
fs.mkdirSync(dir, { recursive: true });
for (const name of fs.readdirSync(dir)) if (name.endsWith('.svg')) fs.rmSync(path.join(dir, name));
for (const sample of SAMPLES) fs.writeFileSync(path.join(dir, sample.file), sample.make());
console.log(`samples/: ${SAMPLES.length} drawings`);
