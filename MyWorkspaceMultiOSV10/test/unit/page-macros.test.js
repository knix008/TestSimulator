import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, toggleTask } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';

describe('Tasks, panels and status labels in pages', () => {
  test('each renders and comes back the same from the page editor', () => {
    const source = ['- [ ] Write the plan', '- [x] Book the room', '> [!WARNING] Prices change on Monday\n> Check again', 'Release is {status:green|Done} and QA {status:yellow|Waiting}'].join('\n\n');
    const html = renderMarkdown(source);
    assert.match(html, /<li class="task-item" data-task="todo"><input type="checkbox" class="task-box" aria-label="to do">Write the plan<\/li>/);
    assert.match(html, /class="task-box" checked/);
    assert.match(html, /<div class="panel panel-warning" data-panel="warning"><div class="panel-body">Prices change on Monday<br>Check again<\/div><\/div>/);
    assert.match(html, /<span class="lozenge lz-green" data-status="green">Done<\/span>/);
    assert.equal(htmlToMarkdown(html), source);
  });

  test('a box ticked in the editor (attribute) is kept; a plain quote stays a quote', () => {
    const edited = '<ul><li class="task-item" data-task="todo"><input type="checkbox" class="task-box" checked>Ship</li></ul>';
    assert.equal(htmlToMarkdown(edited), '- [x] Ship');
    assert.equal(htmlToMarkdown(renderMarkdown('> just a quote')), '> just a quote');
  });

  test('ticking the n-th task changes only that line, never inside code', () => {
    const body = '- [ ] a\n```\n- [ ] code\n```\n- [ ] b';
    assert.equal(toggleTask(body, 1, true), '- [ ] a\n```\n- [ ] code\n```\n- [x] b');
    assert.equal(toggleTask(body, 0), '- [x] a\n```\n- [ ] code\n```\n- [ ] b');
  });
});
