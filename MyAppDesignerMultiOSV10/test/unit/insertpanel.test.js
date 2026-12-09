// The left panel's tool and library groups: every group fills whole rows of the same width.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ASSET_COLUMNS, assetKind, INSERT_TOOLS, TOOL_COLUMNS } from '../../src/editor/insertpanel.js';
import { ASSET_GROUPS, groupItems } from '../../src/domain/assets.js';

test('insert panel: every tool group holds whole rows of the same number of tiles', () => {
  assert.equal(TOOL_COLUMNS, 6);
  for (const [id, ids] of INSERT_TOOLS) {
    assert.equal(ids.length % TOOL_COLUMNS, 0, `${id}: ${ids.length} tiles do not fill rows of ${TOOL_COLUMNS}`);
    assert.equal(new Set(ids).size, ids.length, `${id}: a tile is listed twice`);
  }
  const all = INSERT_TOOLS.flatMap(([, ids]) => ids);
  assert.equal(new Set(all).size, all.length, 'no tile is in two groups');
});

test('insert panel: every library group holds whole rows of its kind of tile', () => {
  assert.deepEqual(ASSET_COLUMNS, { icon: TOOL_COLUMNS, picture: 4, named: 3 });
  for (const group of ASSET_GROUPS) {
    const kind = assetKind(group.id);
    const items = groupItems(group);
    assert.ok(items.length > 0, `${group.id}: empty`);
    assert.equal(items.length % ASSET_COLUMNS[kind], 0, `${group.id}: ${items.length} ${kind} tiles do not fill rows of ${ASSET_COLUMNS[kind]}`);
    assert.equal(new Set(items.map((item) => item.id)).size, items.length, `${group.id}: an id is listed twice`);
  }
  assert.equal(assetKind('shapes'), 'icon');
  assert.equal(assetKind('ui'), 'picture');
  assert.equal(assetKind('devices'), 'named');
});
