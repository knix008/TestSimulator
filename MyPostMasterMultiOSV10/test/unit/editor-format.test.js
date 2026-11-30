// Beautify of request and response bodies (src/editor/code.js): JSON and XML / HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prettyJson, prettyXml } from '../../src/editor/code.js';

test('prettyJson indents and leaves invalid JSON as it is', () => {
  assert.equal(prettyJson('{"a":1,"b":[1,2]}'), '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}');
  assert.equal(prettyJson('{"a":1}', 4), '{\n    "a": 1\n}');
  assert.equal(prettyJson('{oops'), '{oops');
});

test('prettyXml indents nested elements, also one-letter tags, keeps text elements on one line', () => {
  assert.equal(prettyXml('<a><b>1</b><c x="2"/></a>'), '<a>\n  <b>1</b>\n  <c x="2"/>\n</a>');
  assert.equal(prettyXml('<root><list><li>a</li><li>b</li></list></root>'), '<root>\n  <list>\n    <li>a</li>\n    <li>b</li>\n  </list>\n</root>');
  assert.equal(prettyXml('<?xml version="1.0"?><r><x/></r>'), '<?xml version="1.0"?>\n<r>\n  <x/>\n</r>');
  assert.equal(prettyXml('<p>one<br>two</p>'), '<p>\n  one\n  <br>\n  two\n</p>');
  assert.equal(prettyXml('plain text'), 'plain text');
});
