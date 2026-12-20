// Writes public/licenses.txt: the notices of everything in the program that others made. Run it after adding a library or ported code.
//   node scripts/licenses.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);
const read = (...p) => fs.readFileSync(at(...p), 'utf8').replace(/\r\n/g, '\n').trim();
const version = (name) => JSON.parse(read('node_modules', name, 'package.json')).version;
const APACHE = 'Apache License 2.0 (full text: "Apache License 2.0" below)';

const BSD3 = `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:
1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/** What is inside the program itself: title, where it is used, notice. */
const parts = [
  [`three.js ${version('three')}`, 'The 3D view', read('node_modules/three/LICENSE')],
  ['Helvetiker typeface', 'Text objects with no font chosen', read('node_modules/three/examples/fonts/LICENSE')],
  [`Tauri API ${version('@tauri-apps/api')} and dialog plugin ${version('@tauri-apps/plugin-dialog')}`, 'The desktop program', read('node_modules/@tauri-apps/api/LICENSE-MIT')],
  ['Open Image Denoise weights', 'The neural denoiser (public/denoise)', `Copyright 2018 Intel Corporation\n${APACHE}. The files are unchanged.`],
  ['Open Shading Language', 'Simplex and Gabor noise in script nodes (src/core/noiseosl.js), ported to JavaScript', `Copyright (c) Contributors to the Open Shading Language project. All rights reserved.\n\n${BSD3}`],
  ['An Analytic Model for Full Spectral Sky-Dome Radiance', 'Coefficients of the Hosek-Wilkie sky (src/core/skydata.js)', `Copyright (c) 2012-2013 Lukas Hosek and Alexander Wilkie. All rights reserved.\n\n${BSD3}`],
  ['DejaVu Sans Mono', 'The letters of the colour grid (src/core/gridletters.js): pictures of capital letters and digits made from the font', read('scripts/notices/dejavu-sans-mono.txt')],
  ['Cycles', 'The sheen tables (src/core/sheendata.js), the numbers of the atmosphere (src/core/sky.js), and the panoramic projections and the shape of the opening (src/core/lens.js), changed to fit this program', `Copyright 2011-2022 Blender Foundation\n${APACHE}.`],
];

const line = (c) => c.repeat(100);
const out = ['OPEN-SOURCE NOTICES OF MY3DBLENDER', '', 'This program contains the works below. Each stays under its own licence.', ''];
for (const [title, use, notice] of parts) out.push(line('='), title, use, line('-'), '', notice, '');
out.push(line('='), 'Apache License 2.0', line('-'), '', read('public/denoise/LICENSE.txt'), '');

// The desktop program's Rust libraries: each with its licence, and every licence text once.
const tree = execFileSync('cargo', ['tree', '-e', 'normal', '--target', 'all', '--prefix', 'none', '--no-dedupe', '--format', '{p}|{l}'], { cwd: at('src-tauri'), encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
const wanted = new Map(tree.split(/\r?\n/).filter(Boolean).map((l) => { const [, name, v, licence] = /^(\S+) v(\S+)[^|]*\|(.*)$/.exec(l); return [`${name} ${v}`, licence]; }));
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1'], { cwd: at('src-tauri'), encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }));
const texts = new Map();
const crates = meta.packages.filter((p) => p.source && wanted.has(`${p.name} ${p.version}`)).sort((a, b) => a.name.localeCompare(b.name));
out.push(line('='), `Rust libraries of the desktop program (${crates.length})`, line('-'), '');
const wide = Math.max(...crates.map((p) => p.name.length + p.version.length + 1));
for (const p of crates) {
  out.push(`${`${p.name} ${p.version}`.padEnd(wide)}  ${p.license ?? 'see its licence file'}`);
  const dir = path.dirname(p.manifest_path);
  for (const f of fs.readdirSync(dir).filter((x) => /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(x)).sort()) {
    if (!fs.statSync(path.join(dir, f)).isFile()) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim();
    if (/Apache License\s+Version 2\.0/.test(text) && text.length > 9000 && text.length < 12500) continue; // given above
    const key = text.replace(/\s+/g, ' ').toLowerCase();
    if (!texts.has(key)) texts.set(key, { text, of: [] });
    texts.get(key).of.push(p.name);
  }
}
out.push('');
for (const { text, of } of texts.values()) out.push(line('='), [...new Set(of)].join(', '), line('-'), '', text, '');
const target = at('public', 'licenses.txt');
fs.writeFileSync(target, `${out.join('\n').trimEnd()}\n`);
console.log(`public/licenses.txt: ${parts.length} parts, ${crates.length} Rust libraries, ${texts.size} licence texts, ${(fs.statSync(target).size / 1024).toFixed(0)} KB`);
