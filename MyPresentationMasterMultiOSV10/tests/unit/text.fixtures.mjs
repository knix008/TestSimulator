// The equation editor's gallery templates and built-ins, read from the editor source (the
// editor module itself needs the DOM), for tests/unit/text.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'js', 'editor', 'equationEditor.js'), 'utf8');
const unescape = (s) => s.replace(/\\\\/g, '\\').replace(/\\'/g, "'");
export const EQ_GALLERIES_TEX = [
  ...[...src.matchAll(/\bE\('((?:[^'\\]|\\.)*)'\)/g)].map((m) => unescape(m[1])),
  ...[...src.matchAll(/\{ id: '\w+', tex: '((?:[^'\\]|\\.)*)' \}/g)].map((m) => unescape(m[1])),
  ...[...src.matchAll(/E\("((?:[^"\\]|\\.)*)"\)/g)].map((m) => unescape(m[1])),
];
if (EQ_GALLERIES_TEX.length < 120) throw new Error(`only ${EQ_GALLERIES_TEX.length} templates read`);
