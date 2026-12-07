import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { htmlBlocks, screenDoc } from '../../src/domain/export/views.js';
import { exportDocument } from '../../src/domain/export/docexport.js';
import { renderContext } from '../../src/ui/chrome.js';
import { sampleWorkspace } from '../../src/domain/sample.js';

describe('Export of any screen, page or document', () => {
  test('headings, text, lists, tables and pictures become blocks; buttons and inputs are left out', () => {
    const html = '<div class="page"><h1>Plan</h1><div><button>Edit</button><p>First <b>step</b>.</p></div><ul><li>One</li><li>Two</li></ul>'
      + '<table><thead><tr><th>Key</th><th>Status</th></tr></thead><tbody><tr><td>A-1</td><td>Done</td></tr></tbody></table>'
      + '<p><img src="data:image/png;base64,AAAA" alt="chart"></p><input value="x"><pre>a\nb</pre></div>';
    const blocks = htmlBlocks(html);
    assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'p', 'p', 'table', 'image', 'pre']);
    assert.equal(blocks[1].text, 'First step.');
    assert.equal(blocks[2].text, '• One');
    assert.deepEqual(blocks[4].columns.map((c) => c.label), ['Key', 'Status']);
    assert.deepEqual(blocks[4].rows[0].cells, ['A-1', 'Done']);
    assert.deepEqual(blocks[6].lines, ['a', 'b']);
  });

  test('the screen document writes in every format', () => {
    const doc = screenDoc({ title: 'Plan', subtitle: 'SHOP', html: '<h1>Plan</h1><p>Text</p><table><tr><th>A</th></tr><tr><td>1</td></tr></table>' });
    assert.equal(doc.blocks[0].type, 'p', 'the title is not repeated');
    for (const format of ['markdown', 'html', 'docx', 'pdf', 'xlsx']) assert.ok(exportDocument(doc, format, { lang: 'en' }).length > 10, format);
  });

  test('every right-click menu offers Print and Export', () => {
    setLanguage('en');
    const ws = sampleWorkspace(Date.parse('2026-11-15T12:00:00Z'));
    const base = { ws, user: ws.users[0], settings: {} };
    const page = ws.articles?.[0];
    const menus = [{ kind: 'view' }, { kind: 'issue', id: ws.projects[0].issues[0].id }, { kind: 'writing' }, { kind: 'file', id: 'f' }, { kind: 'workspace', id: ws.spaces?.[0]?.id }];
    if (page) menus.push({ kind: 'page', id: page.id });
    for (const menu of menus) {
      const html = renderContext({ ...base, ui: { context: menu } });
      assert.match(html, /data-action="(print|print-target)"/, menu.kind);
      assert.match(html, /data-action="(export-view|export-target)"/, menu.kind);
    }
  });
});
