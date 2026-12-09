// Names: the program never names the design tool it is modelled on, nor carries over words of the
// UML program whose shell it reuses. Every text file of the sources, tests, build tool and
// documents is read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEXT = /\.(js|mjs|rs|toml|json|md|html|css|txt|cmd|sh|ps1|nsh|wxs|svg|yml|yaml)$/i;
const SKIP = new Set(['target', 'node_modules', '.git', 'dist', 'test-results', 'video', 'images', 'third_party', 'gen']);

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : files(full);
    return TEXT.test(entry.name) ? [full] : [];
  });
}

const ALL = [
  ...['src', 'test', 'xtask', 'src-tauri', 'docs', 'samples', 'public', 'assets'].flatMap((dir) => files(path.join(root, dir))),
  ...fs.readdirSync(root).filter((name) => TEXT.test(name)).map((name) => path.join(root, name)),
];

/** Lines of the files that match a pattern, as "file:line: text". */
function hits(pattern) {
  const out = [];
  for (const file of ALL) {
    if (file === fileURLToPath(import.meta.url)) continue; // this file spells the patterns out

    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => { if (pattern.test(line)) out.push(`${path.relative(root, file)}:${i + 1}: ${line.trim().slice(0, 120)}`); });
  }
  return out;
}

test('the files are found', () => {
  assert.ok(ALL.length > 100, `${ALL.length} text files`);
});

test('the design tool the program is modelled on is never named', () => {
  // Spelt out of pieces so this file does not name it either.
  const name = new RegExp(['f', 'i', 'g', 'm', 'a'].join(''), 'i');
  assert.deepEqual(hits(name), []);
});

test('no UML words left over from the program whose shell was reused', () => {
  const star = ['Star', 'UML'].join('');
  assert.deepEqual(hits(new RegExp(`\\b${star}\\b|\\bMyUMLMaker\\b|UML 모델링|UML modeling|\\.mdj\\b`)), []);
});
