import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { imageOptions, imageSuffix, renderMarkdown } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { updateMarkdownImage } from '../../src/ui/imageedit.js';

const files = [{ id: 'f1', name: 'chart.png', mime: 'image/png', data: 'data:image/png;base64,AAAA' }];

describe('Picture size and place', () => {
  test('the Markdown keeps the width and place, and the editor HTML gives them back', () => {
    const source = '![chart](attachment:f1){width=320 align=float-right}';
    const html = renderMarkdown(source, files);
    assert.match(html, /class="md-image img-float-right"/);
    assert.match(html, /data-width="320" style="width:320px"/);
    assert.equal(htmlToMarkdown(html).trim(), source);
  });

  test('a picture as it came has no suffix; odd values are dropped or kept in range', () => {
    assert.equal(htmlToMarkdown(renderMarkdown('![chart](attachment:f1)', files)).trim(), '![chart](attachment:f1)');
    assert.deepEqual(imageOptions('width=5 align=sideways'), { width: 16 });
    assert.deepEqual(imageOptions('width=99999 align=center'), { width: 2400, align: 'center' });
    assert.equal(imageSuffix({ align: 'left' }), '');
    assert.equal(imageSuffix({ width: 200, align: 'center' }), '{width=200 align=center}');
  });

  test('a document picture is changed or taken out in its Markdown, found by its source', () => {
    const body = 'One ![a](attachment:f1)\n\n`![x](attachment:f1)`\n\n![b](attachment:f1){width=90}\n\nEnd';
    assert.equal(updateMarkdownImage(body, { ref: 'attachment:f1', nth: 1 }, { width: 200, align: 'center' }), 'One ![a](attachment:f1)\n\n`![x](attachment:f1)`\n\n![b](attachment:f1){width=200 align=center}\n\nEnd');
    assert.equal(updateMarkdownImage(body, { ref: 'attachment:f1', nth: 1 }, null), 'One ![a](attachment:f1)\n\n`![x](attachment:f1)`\n\n\nEnd');
    assert.equal(updateMarkdownImage(body, { ref: 'attachment:zz', nth: 0 }, null), body);
  });
});
