// No button shows twice: a workbench's toolbar row never repeats a button of the common row above it (file,
// edit, view, right end), nor one of its own; and the idle Task tab does not list the toolbar's commands again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../../src/wb/index.js';
import { WORKBENCHES } from '../../src/wb/registry.js';
import { STD_TOOLBARS, STD_RIGHT } from '../../src/wb/std.js';

const flat = (items) => items.flatMap((it) => (typeof it === 'object' && it?.flyout ? it.flyout : [it])).filter((x) => x !== '-');
const common = new Set([...STD_TOOLBARS.flatMap((t) => flat(t.items)), ...STD_RIGHT]);
const benches = WORKBENCHES instanceof Map ? [...WORKBENCHES.values()] : WORKBENCHES;

test('a workbench toolbar row repeats no button of the common row', () => {
  assert.ok(benches.length > 10);
  for (const wb of benches) {
    const again = (wb.toolbars ?? []).flatMap((t) => flat(t.items)).filter((id) => common.has(id));
    assert.deepEqual(again, [], `${wb.id}: ${again.join(', ')}`);
  }
});

test('a workbench toolbar row shows each of its buttons once', () => {
  for (const wb of benches) {
    const ids = (wb.toolbars ?? []).flatMap((t) => flat(t.items));
    const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepEqual(twice, [], `${wb.id}: ${twice.join(', ')}`);
  }
});

test('the idle Task tab gives a hint, not a second copy of the toolbar', () => {
  const app = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  const idle = app.slice(app.indexOf('function taskBodyHtml'), app.indexOf('function sketchTaskHtml'));
  assert.ok(idle.includes('task-idle'));
  assert.ok(!/toolbars/.test(idle) && !/data-command/.test(idle), 'no command buttons in the idle Task tab');
});
