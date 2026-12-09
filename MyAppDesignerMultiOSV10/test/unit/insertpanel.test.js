// The left panel's tool and library groups: every group fills whole rows of the same width.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ASSET_COLUMNS, assetKind, INSERT_TOOLS, TOOL_COLUMNS } from '../../src/editor/insertpanel.js';
import { ASSET_GROUPS, groupItems } from '../../src/domain/assets.js';
import { importSvg } from '../../src/design/svgimport.js';

test('insert panel: every tool group holds whole rows of the same number of tiles', () => {
  assert.equal(TOOL_COLUMNS, 8);
  for (const [id, ids] of INSERT_TOOLS) {
    assert.equal(ids.length % TOOL_COLUMNS, 0, `${id}: ${ids.length} tiles do not fill rows of ${TOOL_COLUMNS}`);
    assert.equal(new Set(ids).size, ids.length, `${id}: a tile is listed twice`);
  }
  const all = INSERT_TOOLS.flatMap(([, ids]) => ids);
  assert.equal(new Set(all).size, all.length, 'no tile is in two groups');
});

test('insert panel: every library group holds whole rows of its kind of tile', () => {
  assert.deepEqual(ASSET_GROUPS.filter((g) => g.custom).map((g) => g.id), ['myPalettes'], 'only My palettes holds any number (they are the user own)');
  assert.deepEqual(ASSET_COLUMNS, { icon: TOOL_COLUMNS, picture: 5, named: 4 });
  for (const group of ASSET_GROUPS.filter((g) => !g.custom)) {
    const kind = assetKind(group.id);
    const items = groupItems(group);
    assert.ok(items.length >= 40, `${group.id}: ${items.length} items (at least 40 in every group)`);
    assert.equal(items.length % ASSET_COLUMNS[kind], 0, `${group.id}: ${items.length} ${kind} tiles do not fill rows of ${ASSET_COLUMNS[kind]}`);
    assert.equal(new Set(items.map((item) => item.id)).size, items.length, `${group.id}: an id is listed twice`);
  }
  assert.equal(assetKind('shapes'), 'icon');
  assert.equal(assetKind('ui'), 'picture');
  assert.equal(assetKind('devices'), 'named');
});

test('insert panel: every library item has a unique id and both names, and builds a layer or imports from SVG', () => {
  const finite = (n, path) => {
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Number.isFinite(n[key] ?? 0), `${path}: ${key} is ${n[key]}`);
    (n.children ?? []).forEach((c, i) => finite(c, `${path} › ${c.name ?? i}`));
  };
  const ids = new Set();
  for (const group of ASSET_GROUPS.filter((g) => !g.custom)) {
    for (const item of groupItems(group)) {
      assert.ok(!ids.has(item.id), `${item.id} is listed twice`);
      ids.add(item.id);
      assert.ok(item.name && item.ko, `${item.id}: a name is missing`);
      if (item.svg) {
        const { node } = importSvg(item.svg, { name: item.name });
        assert.ok(node.children?.length, `${item.id}: the SVG imports no layers`);
        finite(node, item.id);
      } else finite(item.build(), item.id);
    }
  }
});
