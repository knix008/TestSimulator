// The program was renamed: projects, stored settings and the file extension of the earlier
// version must still be found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, packProject, unpackProject, EXTENSION, FORMAT, LEGACY_EXTENSION, PROJECT_FILE } from '../../src/sim/project.js';
import { migrateLegacyKeys, KEY_PREFIX, STORAGE_KEY } from '../../src/domain/settings.js';

const OLD = ['my', '3d', 'maker'].join('');

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    map,
  };
}

test('project files: new extension and format, earlier ones still open', () => {
  assert.equal(EXTENSION, 'msa');
  assert.equal(FORMAT, 'mysolidanalyzer');
  assert.ok(PROJECT_FILE.test('bracket.msa'));
  assert.ok(PROJECT_FILE.test(`bracket.${LEGACY_EXTENSION.toUpperCase()}`));
  assert.ok(!PROJECT_FILE.test('bracket.stl'));
  const packed = JSON.parse(packProject(createProject('old one')));
  assert.equal(packed.format, FORMAT);
  const back = unpackProject(JSON.stringify({ ...packed, format: OLD }));
  assert.equal(back.name, 'old one');
});

test('stored keys of the earlier version move to the new prefix once', () => {
  const storage = memoryStorage({
    [`${OLD}.settings.v1`]: '{"theme":"old"}',
    [`${OLD}.recent.v1`]: '[1]',
    [`${KEY_PREFIX}recent.v1`]: '[2]',
    other: 'x',
  });
  assert.equal(migrateLegacyKeys(storage), 1);
  assert.equal(storage.getItem(STORAGE_KEY), '{"theme":"old"}');
  // An existing key of this version wins.
  assert.equal(storage.getItem(`${KEY_PREFIX}recent.v1`), '[2]');
  assert.equal([...storage.map.keys()].filter((k) => k.startsWith(`${OLD}.`)).length, 0);
  assert.equal(storage.getItem('other'), 'x');
  assert.equal(migrateLegacyKeys(storage), 0);
  assert.equal(migrateLegacyKeys(null), 0);
});
