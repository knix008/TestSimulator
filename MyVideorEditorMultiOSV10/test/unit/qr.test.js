import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignmentPositions, byteCapacity, dataCodewords, formatBits, qrMatrix, qrSvg, reedSolomon, versionBits } from '../../src/domain/qr.js';

test('Reed–Solomon matches the textbook 1-M example', () => {
  // "HELLO WORLD" at version 1, level M: its 16 data codewords and their 10 error correction codewords.
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(reedSolomon(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format bits of level M for every mask', () => {
  const expected = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  for (let mask = 0; mask < 8; mask++) assert.equal(formatBits(mask).toString(2).padStart(15, '0'), expected[mask], `mask ${mask}`);
});

test('version bits, alignment positions, capacities', () => {
  assert.equal(versionBits(7), 0x07c94);
  assert.equal(versionBits(8), 0x085bc);
  assert.equal(versionBits(10), 0x0a4d3);
  assert.deepEqual(alignmentPositions(1), []);
  assert.deepEqual(alignmentPositions(2), [6, 18]);
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.deepEqual(alignmentPositions(10), [6, 28, 50]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(dataCodewords), [16, 28, 44, 64, 86, 108, 124, 154, 182, 216]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(byteCapacity), [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
});

test('a whole symbol matches a known good one (read back by an independent decoder)', () => {
  const q = qrMatrix('http://192.168.0.5:8080/a');
  assert.equal(q.version, 2);
  assert.equal(q.mask, 2);
  const rows = [
    '#######....##.#...#######', '#.....#...#.#.##..#.....#', '#.###.#.#...#.#.#.#.###.#', '#.###.#.##.###....#.###.#', '#.###.#.##...##...#.###.#',
    '#.....#.#.#.##.#..#.....#', '#######.#.#.#.#.#.#######', '........##.....#.........', '#.#####...####.##.#####..', '##...#.#..##.##..#.....#.',
    '##.#.##.###....#..##.#.##', '.##..#.######...#...#...#', '.#.#..##.#..##....###.###', '######.###....#......#.#.', '#.#.###..#.##..#.#.#.#.##',
    '#..#......##...#.....#..#', '#..##.#....###..#####.#..', '........#.#.###.#...###..', '#######..##.....#.#.#####', '#.....#.###.#..##...##.##',
    '#.###.#.###.##.########..', '#.###.#.##.#..###.###.###', '#.###.#.#........#....#.#', '#.....#...##....#.####..#', '#######.######.#.########',
  ];
  assert.deepEqual(q.modules.map((r) => r.map((v) => (v ? '#' : '.')).join('')), rows);
});

test('the version grows with the text and stops at 10', () => {
  assert.equal(qrMatrix('a'.repeat(14)).version, 1);
  assert.equal(qrMatrix('a'.repeat(15)).version, 2);
  assert.equal(qrMatrix('a'.repeat(213)).version, 10);
  assert.equal(qrMatrix('a'.repeat(213)).size, 57);
  assert.throws(() => qrMatrix('a'.repeat(214)), RangeError);
  // UTF-8 counts bytes, not characters.
  assert.equal(qrMatrix('가'.repeat(5)).version, 2);
});

test('finder patterns and the dark module are in place for every version', () => {
  for (let v = 1; v <= 10; v++) {
    const q = qrMatrix('x'.repeat(byteCapacity(v)));
    assert.equal(q.version, v);
    const n = q.size;
    for (const [x0, y0] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      for (let i = 0; i < 7; i++) {
        assert.ok(q.modules[y0][x0 + i] && q.modules[y0 + 6][x0 + i] && q.modules[y0 + i][x0] && q.modules[y0 + i][x0 + 6], `v${v} finder edge`);
      }
      assert.ok(q.modules[y0 + 3][x0 + 3], `v${v} finder centre`);
    }
    assert.ok(q.modules[n - 8][8], `v${v} dark module`);
  }
});

test('the SVG has a quiet zone and one path', () => {
  const svg = qrSvg('hi', { size: 120 });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 29 29"/);
  assert.equal((svg.match(/<path /g) ?? []).length, 1);
});
