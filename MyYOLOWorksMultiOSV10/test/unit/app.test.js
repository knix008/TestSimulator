// The program around the engine: both languages have the same strings (and the same {placeholders}),
// every string the code asks for exists, every icon the code names exists, the model catalogue is
// consistent (v8 to 26, five tasks, checksums), and the bundled models describe themselves correctly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';
import { hasIcon } from '../../src/icons.js';
import { later, setLanguage, timeText } from '../../src/i18n.js';
import { BUNDLED_MODELS, DATASETS, FAMILY_LABELS, MODELS, SAMPLE_IMAGES, TORCH_VARIANTS } from '../../src/yolo/catalog.js';
import { readOnnxInfo } from '../../src/yolo/onnxmeta.js';
import { describeModel, FAMILIES, TASKS } from '../../src/yolo/models.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sources = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'i18n') walk(p); } else if (e.name.endsWith('.js')) sources.push([path.relative(root, p).replace(/\\/g, '/'), fs.readFileSync(p, 'utf8')]);
  }
})(path.join(root, 'src'));
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

describe('translations', () => {
  test('a log line written earlier follows a later change of language; its parameters keep their first value', () => {
    setLanguage('ko');
    let backend = 'wasm';
    const line = later('log.model', { name: 'yolo26n.onnx', task: () => 'detect', ms: 12, backend: ((b) => () => b)(backend) });
    backend = 'webgpu';
    const koText = line();
    setLanguage('en');
    const enText = line();
    setLanguage('ko');
    assert.notEqual(koText, enText);
    assert.ok(enText.includes('yolo26n.onnx') && enText.includes('12') && enText.includes('wasm') && !enText.includes('webgpu'), enText);
    assert.ok(!/[가-힣]/.test(enText), enText);
  });

  test('times follow the program\'s language, not the system\'s', () => {
    const at = new Date(2026, 0, 1, 15, 4, 5);
    setLanguage('en');
    const enTime = timeText(at, true);
    setLanguage('ko');
    const koTime = timeText(at, true);
    assert.match(enTime, /PM/);
    assert.match(koTime, /오후/);
  });

  test('Korean and English have the same keys', () => {
    const onlyKo = Object.keys(ko).filter((k) => !(k in en));
    const onlyEn = Object.keys(en).filter((k) => !(k in ko));
    assert.deepEqual([onlyKo, onlyEn], [[], []]);
  });

  test('every string has the same {placeholders} in both languages, and none is empty', () => {
    const bad = Object.keys(ko).filter((k) => placeholders(ko[k]) !== placeholders(en[k]) || !String(ko[k]).trim() || !String(en[k]).trim());
    assert.deepEqual(bad, []);
  });

  test("every t('…') key in the code exists", () => {
    const groups = new Set(Object.keys(en).map((k) => k.split('.')[0]));
    const missing = new Set();
    for (const [file, text] of sources) {
      for (const m of text.matchAll(/\b(?:t|later)\(\s*'([a-z][\w]*\.[\w.]+)'/g)) if (!(m[1] in en) && groups.has(m[1].split('.')[0])) missing.add(`${m[1]} (${file})`);
    }
    assert.deepEqual([...missing], []);
  });

  test('every translation key the code names in a string (also through helpers) exists', () => {
    // 'group.name' literals whose group is a translation group; prefixes ('fx.kind.') and file names are not keys.
    const groups = new Set(Object.keys(en).map((k) => k.split('.')[0]));
    const missing = new Set();
    for (const [file, text] of sources) {
      for (const m of text.matchAll(/'([a-z][a-zA-Z]*\.[a-zA-Z][\w.]*[a-zA-Z0-9])'/g)) {
        const key = m[1];
        if (!groups.has(key.split('.')[0]) || key in en || /\.(js|mjs|json|onnx|pt|yaml|png|jpg|html|css|svg|txt|csv|zip)$/.test(key)) continue;
        if (Object.keys(en).some((k) => k.startsWith(`${key}.`))) continue; // a prefix the code completes
        missing.add(`${key} (${file})`);
      }
    }
    assert.deepEqual([...missing], []);
  });

  test('no Korean particle guesses like 은(는) / 을(를)', () => {
    assert.deepEqual(Object.entries(ko).filter(([, v]) => /\((은|는|이|가|을|를|으)\)/.test(v)).map(([k]) => k), []);
  });

  test('no text of the program it was made from (UML, diagrams) is left', () => {
    const left = Object.keys(en).filter((k) => /\bUML\b|StarUML|diagram|Mermaid|PlantUML|\.myuml/i.test(`${en[k]} ${ko[k]}`) || /다이어그램/.test(ko[k]));
    assert.deepEqual(left, []);
  });
});

describe('icons', () => {
  test('every icon the code names exists', () => {
    const missing = new Set();
    // Helpers that take an icon name, and where: the same helper name means different things in different files.
    const everywhere = [/\bicon\(\s*'(\w+)'/g, /\bicon:\s*'(\w+)'/g, /glyph:\s*'(\w+)'/g, /data-icon="(\w+)"/g, /emptyState\(\s*'(\w+)'/g];
    const perFile = {
      'src/popup.js': [/\brow\(\s*'(\w+)'/g, /\bnumberRow\(\s*'(\w+)'/g, /\btoggle\(\s*'\w+',\s*t\('[\w.]+'\),\s*'(\w+)'/g],
      'src/ui/panels.js': [/\bsection\(\s*'(\w+)'/g],
    };
    for (const [file, text] of sources) {
      if (/icons(-yolo)?\.js$/.test(file)) continue;
      for (const re of [...everywhere, ...(perFile[file] ?? [])]) for (const m of text.matchAll(re)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
    }
    assert.deepEqual([...missing], []);
  });
});

describe('catalogue', () => {
  test('every family from YOLOv8 to YOLO26 and every task is there', () => {
    assert.deepEqual(Object.keys(FAMILY_LABELS), FAMILIES);
    for (const f of FAMILIES) assert.ok(MODELS.some((m) => m.family === f), `a ${f} model`);
    for (const task of TASKS) assert.ok(MODELS.some((m) => m.task === task), `a ${task} model`);
  });

  test('ids are unique, every download has a size and a SHA-256', () => {
    const ids = MODELS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const m of MODELS) {
      assert.match(m.sha256 ?? '', /^[0-9a-f]{64}$/, `${m.id} checksum`);
      assert.ok(m.bytes > 1e6, `${m.id} size`);
      assert.match(m.url, /^https:\/\//, `${m.id} url`);
    }
  });

  test('bundled models, pictures and datasets are in the program', () => {
    for (const b of BUNDLED_MODELS) assert.ok(fs.existsSync(path.join(root, 'models', b.file)), b.file);
    for (const s of SAMPLE_IMAGES) assert.ok(fs.existsSync(path.join(root, 'samples', 'images', s.file)), s.file);
    for (const d of DATASETS.filter((x) => x.bundled)) assert.ok(fs.existsSync(path.join(root, 'samples', 'datasets', d.id, 'data.yaml')), d.id);
    // Classification datasets are plain folders (train/<class>/…); the others need their data.yaml.
    for (const d of DATASETS.filter((x) => !x.bundled && x.task !== 'classify')) assert.ok(fs.existsSync(path.join(root, 'catalog', 'datasets', `${d.id}.yaml`)), `${d.id}.yaml`);
  });

  test('PyTorch builds: a CPU build and CUDA builds', () => {
    const ids = TORCH_VARIANTS.map((v) => v.id);
    for (const id of ['cpu', 'cu126', 'cu128', 'default']) assert.ok(ids.includes(id), id);
  });
});

describe('bundled models describe themselves', () => {
  for (const b of BUNDLED_MODELS) {
    test(b.file, async () => {
      const bytes = new Uint8Array(fs.readFileSync(path.join(root, 'models', b.file)));
      const m = describeModel(readOnnxInfo(bytes), b.file);
      assert.equal(m.task, b.task);
      assert.equal(m.layout, b.task === 'classify' ? 'classify' : b.id.startsWith('yolo26') ? 'end2end' : 'classic');
      assert.equal(m.names.length, m.nc);
      assert.ok(m.nc >= 1);
      if (b.task === 'pose') assert.deepEqual(m.kptShape, [17, 3]);
      if (b.task !== 'classify') assert.deepEqual(m.imgsz, [640, 640]);
    });
  }
});
