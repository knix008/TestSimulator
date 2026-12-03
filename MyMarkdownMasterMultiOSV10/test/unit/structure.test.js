// Left panel › Structure: the note's whole structure as a tree (headings nest; blocks under their heading).
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStructure, structureKeys } from '../../src/panels/structure.js';

const NOTE = `---
tags: [a]
status: done
---
Intro paragraph before any heading.

# Title

Some text
over two lines.

## Lists
- one
- two
  - nested

1. first
2. second

- [x] done
- [ ] open

## Blocks
| a | b | c |
| --- | --- | --- |
| 1 | 2 | 3 |

\`\`\`js
const x = 1;
\`\`\`

\`\`\`mermaid
graph LR
  A --> B
\`\`\`

$$
E = mc^2
$$

> [!tip] A tip
> body

> a plain quote

![[photo.jpg|300]]

---

### Deep
text
# Second top
`;

const kinds = (node) => node.children.map((c) => c.kind);

test('structure: properties, then headings nesting by level with their blocks in order', () => {
  const tree = parseStructure(NOTE);
  assert.deepEqual(kinds(tree), ['properties', 'paragraph', 'heading', 'heading']);
  assert.equal(tree.children[0].children.length, 2, 'two property keys');
  const [, , title, second] = tree.children;
  assert.equal(title.label, 'Title');
  assert.equal(second.label, 'Second top');
  assert.deepEqual(kinds(title), ['paragraph', 'heading', 'heading']);
  const [, lists, blocks] = title.children;
  assert.deepEqual(kinds(lists), ['bullets', 'numbered', 'tasks']);
  assert.equal(lists.children[0].children.length, 3, 'list items incl. nested');
  assert.deepEqual(lists.children[2].children.map((x) => x.kind), ['taskDone', 'taskTodo']);
  assert.deepEqual(kinds(blocks), ['table', 'code', 'diagram', 'math', 'callout', 'quote', 'picture', 'rule', 'heading']);
  assert.equal(blocks.children[8].label, 'Deep');
  assert.equal(blocks.children[8].level, 3);
});

test('structure: every node points at its line (0-based), fold keys are the nodes with children', () => {
  const lines = NOTE.split('\n');
  const walk = (node) => { for (const c of node.children ?? []) { if (c.kind === 'heading') assert.match(lines[c.line], /^#+ /, c.label); walk(c); } };
  walk(parseStructure(NOTE));
  const keys = structureKeys(NOTE);
  assert.ok(keys.includes(String(lines.indexOf('# Title'))));
  assert.ok(keys.length >= 6);
  assert.deepEqual(parseStructure('').children, []);
});
