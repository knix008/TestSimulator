// Blocks (src/domain/blocks.js): types, creation, tree walking and editing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_TYPES, TURN_TYPES, blockLabel, blocksText, canHaveChildren, cloneBlocks, createBlock, findBlock, flatten, headingLevel, headings, insertBlock,
  isHeading, isToggleType, listNumber, removeBlock, turnInto, visibleOrder, walk,
} from '../../src/domain/blocks.js';

test('every block type has both labels, an icon, a group and slash keywords', () => {
  for (const [type, def] of Object.entries(BLOCK_TYPES)) {
    assert.ok(def.ko && def.en && def.icon && def.group, type);
    assert.equal(typeof def.keys, 'string', type);
  }
  assert.equal(blockLabel('h1', 'en'), 'Heading 1');
  assert.equal(blockLabel('database', 'ko'), '데이터베이스');
});

test('createBlock fills type defaults', () => {
  assert.equal(createBlock('todo').props.checked, false);
  assert.equal(createBlock('code').props.language, 'plain');
  assert.equal(createBlock('callout').props.icon, '💡');
  assert.equal(createBlock('table').props.rows.length, 3);
  assert.equal(createBlock('toggle').props.open, true);
  const cols = createBlock('columns3');
  assert.equal(cols.type, 'columns');
  assert.equal(cols.children.length, 3);
  assert.ok(cols.children.every((c) => c.type === 'column' && c.children.length === 1));
});

test('find, insert, remove and walk nested blocks', () => {
  const child = createBlock('text', 'child');
  const parent = createBlock('toggle', 'parent');
  parent.children.push(child);
  const blocks = [createBlock('text', 'a'), parent];
  assert.equal(findBlock(blocks, child.id).parent, parent);
  assert.equal(findBlock(blocks, child.id).depth, 1);
  const added = insertBlock(blocks, createBlock('text', 'after a'), blocks[0].id);
  assert.equal(blocks[1], added);
  insertBlock(blocks, createBlock('text', 'inside'), parent.id, { inside: true });
  assert.equal(parent.children.length, 2);
  assert.equal(flatten(blocks).length, 5);
  assert.equal(removeBlock(blocks, child.id), child);
  assert.equal(findBlock(blocks, child.id), null);
  let count = 0;
  walk(blocks, () => { count += 1; return count < 2; });
  assert.equal(count, 2);
});

test('visibleOrder skips the inside of closed toggles and reads columns', () => {
  const toggle = createBlock('toggle', 't');
  toggle.children.push(createBlock('text', 'hidden'));
  toggle.props.open = false;
  const cols = createBlock('columns2');
  assert.deepEqual(visibleOrder([toggle, cols]).map((b) => b.type), ['toggle', 'text', 'text']);
  toggle.props.open = true;
  assert.equal(visibleOrder([toggle]).length, 2);
});

test('cloneBlocks gives new ids and maps old to new', () => {
  const block = createBlock('toggle', 'x');
  block.children.push(createBlock('text', 'y'));
  const map = new Map();
  const [copy] = cloneBlocks([block], map);
  assert.notEqual(copy.id, block.id);
  assert.equal(map.get(block.id), copy.id);
  assert.notEqual(copy.children[0].id, block.children[0].id);
  copy.props.open = false;
  assert.equal(block.props.open, true);
});

test('turnInto keeps text, converts code text and moves children out of leaf types', () => {
  const block = createBlock('text', '<b>a</b>');
  turnInto(block, 'todo');
  assert.equal(block.type, 'todo');
  assert.equal(block.props.checked, false);
  turnInto(block, 'code');
  assert.equal(block.text, 'a');
  turnInto(block, 'h1');
  assert.equal(block.text, 'a');
  block.children.push(createBlock('text', 'kid'));
  const { moved } = turnInto(block, 'h2');
  assert.equal(moved.length, 1);
  assert.equal(block.children.length, 0);
  assert.ok(TURN_TYPES.includes('page'));
});

test('headings, levels, list numbers and text', () => {
  const blocks = [createBlock('h1', 'A'), createBlock('numbered', 'x'), createBlock('numbered', 'y'), createBlock('text', 'z'), createBlock('numbered', 'w'), createBlock('toggleH2', 'B')];
  assert.deepEqual(headings(blocks).map((h) => [h.level, h.text]), [[1, 'A'], [2, 'B']]);
  assert.equal(listNumber(blocks, 2), 2);
  assert.equal(listNumber(blocks, 4), 1);
  assert.equal(isHeading('toggleH3'), true);
  assert.equal(headingLevel('h3'), 3);
  assert.equal(isToggleType('toggleH1'), true);
  assert.equal(canHaveChildren('h1'), false);
  const table = createBlock('table', '', { rows: [['a', 'b']] });
  assert.ok(blocksText([...blocks, table, createBlock('equation', '', { tex: 'x^2' })]).includes('a\tb'));
});
