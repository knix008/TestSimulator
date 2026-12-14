// What ships with the program: the sample vaults (both languages), the translations and the icons.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSampleVault, SAMPLE_VAULTS, sampleStartNote } from '../../src/domain/samples.js';
import { parseNote } from '../../src/domain/metadata.js';
import { splitFrontmatter } from '../../src/domain/frontmatter.js';
import { VaultIndex } from '../../src/domain/vaultindex.js';
import { hasIcon } from '../../src/icons.js';
import en from '../../src/i18n/en.js';
import ko from '../../src/i18n/ko.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = path.join(root, 'src');
const sources = () => {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) { if (name !== 'i18n' && name !== 'vendor') walk(full); } else if (name.endsWith('.js')) out.push(full);
    }
  };
  walk(src);
  return out.map((file) => ({ file: path.relative(root, file), text: fs.readFileSync(file, 'utf8') }));
};

for (const language of ['ko', 'en']) {
  for (const sample of SAMPLE_VAULTS) {
    test(`sample "${sample.id}" (${language}): notes parse, every link and embed resolves, canvases are valid`, () => {
      const { name, files } = buildSampleVault(sample.id, language);
      assert.equal(name, sample[language][0]);
      const index = new VaultIndex();
      const paths = Object.keys(files);
      const folders = [...new Set(paths.flatMap((p) => p.split('/').slice(0, -1).map((_, k, parts) => parts.slice(0, k + 1).join('/'))))];
      index.setEntries([...folders.map((p) => ({ path: p, dir: true })), ...paths.map((p) => ({ path: p, dir: false, size: 1, mtime: 0 }))]);
      for (const [p, text] of Object.entries(files)) if (p.endsWith('.md')) index.setText(p, text);
      assert.ok(files[sampleStartNote(sample.id, language)] != null, 'the start note exists');
      const unresolved = [];
      for (const [p, text] of Object.entries(files)) {
        if (p.endsWith('.md')) {
          splitFrontmatter(text);
          if (p.startsWith('Templates/')) continue;
          for (const link of parseNote(text).links) {
            if (/^[a-z]+:/i.test(link.path)) continue;
            if (!index.resolve(link.path, p)) unresolved.push(`${p} → ${link.original}`);
          }
        } else if (p.endsWith('.canvas')) {
          const canvas = JSON.parse(text);
          assert.ok(Array.isArray(canvas.nodes) && Array.isArray(canvas.edges), `${p} has nodes and edges`);
          const ids = new Set(canvas.nodes.map((n) => n.id));
          for (const node of canvas.nodes) if (node.type === 'file') assert.ok(files[node.file] != null, `${p}: card file ${node.file}`);
          for (const edge of canvas.edges) assert.ok(ids.has(edge.fromNode) && ids.has(edge.toNode), `${p}: edge ${edge.id}`);
        }
      }
      // The guide shows on purpose how a link to a missing note creates it; daily-note samples may
      // link to days that are made when opened. Nothing else may dangle.
      const ON_PURPOSE = ['링크와 백링크.md → [[새 아이디어]]', 'Links and backlinks.md → [[New idea]]'];
      assert.deepEqual(unresolved.filter((u) => !ON_PURPOSE.includes(u) && (!/\d{4}-\d{2}-\d{2}/.test(u) || sample.id !== 'journal')), []);
    });
  }
}

test('Korean and English have the same keys, no empty texts and the same {placeholders}', () => {
  const k = Object.keys(ko).sort();
  const e = Object.keys(en).sort();
  assert.deepEqual(k.filter((x) => !(x in en)), [], 'only in Korean');
  assert.deepEqual(e.filter((x) => !(x in ko)), [], 'only in English');
  const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const bad = k.filter((key) => !String(ko[key]).trim() || !String(en[key]).trim() || holes(ko[key]) !== holes(en[key]));
  assert.deepEqual(bad, []);
});

test('every literal t(\'key\') in the program has a translation', () => {
  const missing = new Set();
  for (const { file, text } of sources()) {
    for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w.-]*\.[\w.-]+)'/g)) if (!(m[1] in en)) missing.add(`${m[1]} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

test('no third-party product names in the user interface texts', () => {
  const names = /\b(obsidian|notion|evernote|onenote|logseq|roam research|staruml|plantuml|enterprise architect)\b/i;
  const hits = [...Object.entries(en), ...Object.entries(ko)].filter(([, v]) => names.test(String(v))).map(([key]) => key);
  assert.deepEqual(hits, []);
});

test('every icon named in the program exists (no placeholder dots)', () => {
  const missing = new Set();
  const re = /\b(?:icon|iconButton|glyph)\(\s*'([A-Za-z0-9]+)'|data-icon="([A-Za-z0-9]+)"|\bicon:\s*'([A-Za-z0-9]+)'|\bglyph:\s*'([A-Za-z0-9]+)'/g;
  for (const { file, text } of sources()) {
    for (const m of text.matchAll(re)) {
      const name = m[1] || m[2] || m[3] || m[4];
      if (!hasIcon(name)) missing.add(`${name} (${file})`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('no two commands share a default shortcut', () => {
  const app = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
  const byKey = new Map();
  for (const [, id, key] of app.matchAll(/^ {2}(\w+): \{ icon: '[^']*', label: '[^']*', key: '([^']+)'/gm)) byKey.set(key, [...(byKey.get(key) ?? []), id]);
  assert.ok(byKey.size > 30, `default shortcuts found: ${byKey.size}`);
  assert.deepEqual([...byKey].filter(([, ids]) => ids.length > 1), []);
});
