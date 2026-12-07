// The command parity map (scripts/parity/command-parity.json): every GUI command of the reference program, by
// workbench, with this program's answer — have / partial / missing / na (the reference's own developer self-tests).
// The map must stay true: an id it cites exists, every entry has a verdict and a note, and the totals are printed
// so the remaining work is visible on every run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';

const map = JSON.parse(fs.readFileSync(new URL('../../scripts/parity/command-parity.json', import.meta.url), 'utf8'));
const VERDICTS = ['have', 'partial', 'missing', 'na'];

test('the parity map lists each reference command once, with a verdict', () => {
  assert.equal(map.length, 1111);
  assert.equal(new Set(map.map((r) => r.name)).size, map.length, 'no command twice');
  for (const r of map) {
    assert.ok(VERDICTS.includes(r.verdict), `${r.name}: verdict ${r.verdict}`);
    assert.ok(r.wb && r.name && typeof r.note === 'string', `${r.name}: wb, name and note`);
    if (r.verdict === 'missing' || r.verdict === 'na') assert.ok(r.note.length > 5, `${r.name}: says what is missing, or why it does not apply`);
  }
});

test('every command id the map cites exists', () => {
  const unknown = map.flatMap((r) => (r.ids ?? []).filter((id) => !COMMANDS.has(id)).map((id) => `${r.name} → ${id}`));
  assert.deepEqual(unknown, []);
});

test('coverage (printed): have / partial / missing / na', () => {
  const totals = Object.fromEntries(VERDICTS.map((v) => [v, map.filter((r) => r.verdict === v).length]));
  const applicable = map.length - totals.na;
  console.log(`  parity: ${totals.have} have, ${totals.partial} partial, ${totals.missing} missing, ${totals.na} n/a — ${((totals.have / applicable) * 100).toFixed(1)}% of ${applicable} complete`);
  assert.equal(totals.have + totals.partial + totals.missing + totals.na, map.length);
});
