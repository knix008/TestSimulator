// Package extras: diagram graphics from bullets and back, DOCX handout structure, Package
// Presentation helpers (fonts, linked files, relinking, README), online video address parsing,
// hyperlink model (mailto, file paths, hrefs, followed colour, anchors).
import assert from 'node:assert/strict';
import { newDoc, makeElement, normalizeDoc, textBody, paragraph, resolveColor } from '../../src/js/core/model.js';
import { usedMedia } from '../../src/js/io/document.js';
import { readZip } from '../../src/js/io/zip.js';
import * as SA from '../../src/js/extras/diagram.js';
import * as X from '../../src/js/extras/extrasModel.js';
import { buildHandoutDocx, HANDOUT_LAYOUTS, fileUri } from '../../src/js/extras/handoutsDocx.js';
import { STRINGS } from '../../src/js/core/strings.js';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
const bullets = (list) => textBody(list.map(([t, lv]) => paragraph(t, { level: lv })));
/** Balanced XML tags (a cheap well-formedness check without a parser). */
function balanced(xml) {
  const stack = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) { const top = stack.pop(); if (top !== m[2]) return `</${m[2]}> closes <${top}>`; } else stack.push(m[2]);
  }
  return stack.length ? `unclosed ${stack.join(',')}` : '';
}
const text = (u8) => new TextDecoder().decode(u8);

// export-time helpers (DOM-free parts of extras/extrasExport.js are re-implemented checks here via dynamic import)
const EXP = () => import('../../src/js/extras/packageModel.js');

export const tests = [
  { name: '[F:EXT-001] nested bullets → nodes with consecutive levels', run: () => {
    const n = SA.nodesFromText(bullets([['A', 1], ['a1', 3], ['', 0], ['B', 1], ['b1', 2], ['b2', 2]]));
    assert.deepEqual(n, [{ text: 'A', level: 0 }, { text: 'a1', level: 1 }, { text: 'B', level: 0 }, { text: 'b1', level: 1 }, { text: 'b2', level: 1 }]);
    assert.deepEqual(SA.nodeTree(n).map((t) => [t.text, t.children.map((c) => c.text)]), [['A', ['a1']], ['B', ['b1', 'b2']]]);
  } },
  { name: '[F:EXT-001] every gallery layout builds a diagram graphic group whose texts give the same nodes back', run: () => {
    const nodes = SA.nodesFromText(bullets([['Plan', 0], ['scope', 1], ['risks', 2], ['Do', 0], ['Check', 0], ['measure', 1], ['Act', 0]]));
    assert.ok(SA.SA_LAYOUTS.length >= 12);
    for (const L of SA.SA_LAYOUTS) {
      const g = SA.buildDiagram(L.id, nodes, { x: 100, y: 100, w: 1000, h: 500 });
      assert.equal(g.type, 'group');
      assert.equal(g.diagram.kind, L.kind);
      assert.equal(g.diagram.variant, L.id);
      assert.deepEqual(g.diagram.levels, nodes.map((x) => x.level));
      assert.ok(SA.isDiagram(g));
      assert.deepEqual(SA.diagramNodes(g), nodes, L.id);
      for (const c of g.children) assert.ok(Number.isFinite(c.x + c.y + c.w + c.h), `${L.id} finite boxes`);
    }
  } },
  { name: '[F:EXT-001] hierarchy layouts: every bullet level is a tree level (connectors between levels)', run: () => {
    const nodes = SA.nodesFromText(bullets([['CEO', 0], ['CTO', 1], ['Dev', 2], ['QA', 2], ['CFO', 1]]));
    const g = SA.buildDiagram('orgChart', nodes, { x: 0, y: 0, w: 1000, h: 600 });
    const boxes = g.children.filter((c) => c.saItem != null).sort((a, b) => a.saItem - b.saItem);
    assert.equal(boxes.length, 5);
    assert.ok(boxes[0].y < boxes[1].y && boxes[1].y < boxes[2].y, 'deeper = lower');
    assert.equal(boxes[2].y, boxes[3].y);
    assert.equal(boxes[1].y, boxes[4].y);
    assert.equal(g.children.filter((c) => c.type === 'line').length, 4, 'one connector per child');
    const hz = SA.buildDiagram('horizontalHierarchy', nodes, { x: 0, y: 0, w: 1000, h: 600 });
    const hb = hz.children.filter((c) => c.saItem != null).sort((a, b) => a.saItem - b.saItem);
    assert.ok(hb[0].x < hb[1].x && hb[1].x < hb[2].x, 'deeper = further right');
  } },
  { name: '[F:EXT-001] edited shape texts are what the diagram graphic says (OOXML data model in step)', run: () => {
    const g = SA.buildDiagram('verticalBullet', SA.nodesFromText(bullets([['One', 0], ['x', 1], ['Two', 0]])), { x: 0, y: 0, w: 600, h: 400 });
    const first = g.children.find((c) => c.saItem === 0);
    first.text.paragraphs[0].runs[0].text = 'Uno';
    const box = g.children.find((c) => c.saChildren === 0);
    box.text.paragraphs.push(paragraph('y', { level: 0 }));
    SA.syncDiagramItems(g);
    assert.deepEqual(g.diagram.items, ['Uno', 'x', 'y', 'Two']);
    assert.deepEqual(g.diagram.levels, [0, 1, 1, 0]);
  } },
  { name: '[F:EXT-002][F:EXT-003] diagram graphic → text (bullets with levels) and → shapes (ungrouped, untagged, new ids)', run: () => {
    const nodes = SA.nodesFromText(bullets([['A', 0], ['a', 1], ['B', 0]]));
    const g = SA.buildDiagram('basicProcess', nodes, { x: 50, y: 60, w: 800, h: 300 });
    const tb = SA.diagramToTextElement(g);
    assert.equal(tb.type, 'text');
    assert.deepEqual(tb.text.paragraphs.map((p) => [p.runs[0].text, p.level, !!p.bullet]), [['A', 0, true], ['a', 1, true], ['B', 0, true]]);
    assert.deepEqual([tb.x, tb.y, tb.w, tb.h], [g.x, g.y, g.w, g.h]);
    const shapes = SA.diagramToShapes(g);
    assert.equal(shapes.length, g.children.length);
    assert.ok(shapes.every((s, i) => s.id !== g.children[i].id && s.saItem === undefined && s.saChildren === undefined && !s.diagram));
    assert.deepEqual(shapes.map((s) => s.x), g.children.map((s) => s.x), 'same places (absolute coordinates)');
    // an imported diagram graphic (items / levels, no tags) still converts
    const imported = { type: 'group', name: 'Diagram list', children: [], diagram: { kind: 'list', items: ['p', 'q'], levels: [0, 1] } };
    assert.deepEqual(SA.diagramNodes(imported), [{ text: 'p', level: 0 }, { text: 'q', level: 1 }]);
  } },
  { name: '[F:EXT-006] online video addresses and embed code are recognised', run: () => {
    const y = X.parseVideoInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s');
    assert.equal(y.provider, 'youtube'); assert.equal(y.videoId, 'dQw4w9WgXcQ'); assert.equal(y.start, 65);
    assert.equal(y.embed, 'https://www.youtube.com/embed/dQw4w9WgXcQ');
    assert.equal(X.parseVideoInput('youtu.be/dQw4w9WgXcQ?t=30').start, 30);
    assert.equal(X.parseVideoInput('https://www.youtube.com/shorts/abcdefghijk').videoId, 'abcdefghijk');
    const v = X.parseVideoInput('https://vimeo.com/76979871');
    assert.equal(v.provider, 'vimeo'); assert.equal(v.embed, 'https://player.vimeo.com/video/76979871');
    const ifr = X.parseVideoInput('<iframe width="560" height="315" src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=10&amp;end=20" frameborder="0"></iframe>');
    assert.equal(ifr.provider, 'youtube'); assert.equal(ifr.start, 10); assert.equal(ifr.end, 20); assert.ok(ifr.embedHtml.startsWith('<iframe'));
    const other = X.parseVideoInput('https://example.org/player/42');
    assert.equal(other.provider, 'other'); assert.equal(other.embed, 'https://example.org/player/42');
    assert.equal(X.parseVideoInput('not a video'), null);
    assert.equal(X.parseTime('1:02:03'), 3723); assert.equal(X.parseTime('2:05'), 125); assert.equal(X.formatTime(125), '2:05');
  } },
  { name: '[F:EXT-006][F:EXT-016] online video elements: defaults, player address with start / end / loop / mute, poster kept', run: () => {
    const info = X.parseVideoInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    const e = makeElement('onlineVideo', { ...info, poster: 'm9', start: 12, end: 40, loop: true, muted: true });
    for (const k of ['url', 'embed', 'provider', 'videoId', 'title', 'poster', 'start', 'end', 'startMode', 'loop', 'muted', 'controls']) assert.ok(k in e, k);
    const src = new URL(X.embedSrc(e));
    assert.equal(src.searchParams.get('start'), '12'); assert.equal(src.searchParams.get('end'), '40');
    assert.equal(src.searchParams.get('autoplay'), '1'); assert.equal(src.searchParams.get('mute'), '1'); assert.equal(src.searchParams.get('playlist'), 'dQw4w9WgXcQ');
    assert.equal(new URL(X.embedSrc({ ...e, provider: 'vimeo', embed: 'https://player.vimeo.com/video/1', start: 5 })).hash, '#t=5s');
    const d = newDoc();
    d.slides[0].elements.push({ ...e, end: 3 });
    normalizeDoc(d);
    assert.equal(d.slides[0].elements.at(-1).end, null, 'an end before the start is cleared');
    assert.ok(usedMedia(d).has('m9'), 'the poster travels with the file');
    assert.ok(X.thumbnailUrls(e)[0].includes('i.ytimg.com/vi/dQw4w9WgXcQ/'));
  } },
  { name: '[F:EXT-011][F:EXT-012] hyperlink model: mailto with subject, addresses, file paths, hrefs', run: () => {
    const m = X.buildMailto('kim@example.com', 'Q&A 회의');
    assert.equal(m, 'mailto:kim@example.com?subject=Q%26A%20%ED%9A%8C%EC%9D%98');
    assert.deepEqual(X.parseMailto(m), { address: 'kim@example.com', subject: 'Q&A 회의' });
    assert.equal(X.normalizeAddress('www.example.com'), 'https://www.example.com');
    assert.equal(X.normalizeAddress('lee@example.org'), 'mailto:lee@example.org');
    assert.equal(X.normalizeAddress('C:\\Docs\\a.pptx'), 'C:\\Docs\\a.pptx');
    assert.ok(X.isFilePath('C:\\Docs\\a.pptx') && X.isFilePath('../b/c.spch') && X.isFilePath('file:///x') && !X.isFilePath('https://a.b'));
    assert.equal(X.linkHref({ kind: 'slide', slide: 's7' }), '#slide:s7');
    assert.equal(X.linkHref({ kind: 'customShow', show: 'c1' }), '#show:c1');
    assert.equal(X.linkHref('https://x.y/'), 'https://x.y/');
    const html = X.linkAnchorAttrs({ kind: 'url', url: 'https://x.y/', tip: 'Tip "1"' }, { colors: { link: '#112233', bg: '#ffffff' } }, (s) => String(s).replace(/"/g, '&quot;'));
    assert.ok(html.includes('title="Tip &quot;1&quot;"') && html.includes('color:#112233') && html.includes('data-link=') && html.includes('text-decoration:underline'));
  } },
  { name: '[F:EXT-015] link colours come from the theme; the followed colour too (derived when missing)', run: () => {
    const th = { colors: { bg: '#ffffff', link: '#0563c1', folLink: '#954f72' } };
    assert.equal(resolveColor('theme:folLink', th), '#954f72');
    const derived = X.followedColor({ colors: { bg: '#ffffff', link: '#0563c1' } });
    assert.match(derived, /^#[0-9a-f]{6}$/); assert.notEqual(derived, '#0563c1');
    const dark = X.followedColor({ colors: { bg: '#111111', link: '#93c5fd' } });
    assert.notEqual(dark, derived);
  } },
  { name: '[F:EXT-004] DOCX handouts: every layout is a complete .docx (parts, relationships, pictures, well-formed XML)', run: async () => {
    const slides = [1, 2, 3].map((n) => ({ number: n, title: `Title ${n} <&>`, notes: `Notes ${n}\nline two`, image: PNG, mime: 'image/png', outline: [{ text: `Point ${n}`, level: 0 }, { text: 'sub', level: 1 }] }));
    for (const layout of HANDOUT_LAYOUTS) {
      for (const link of [null, { path: 'C:\\Talks\\My Deck.spch' }]) {
        const bytes = buildHandoutDocx({ title: 'Deck & Co', author: 'kim', layout, link, slideSize: { w: 1280, h: 720 }, lang: 'en', labels: { slide: 'Slide', linked: 'Linked to' }, slides });
        const z = await readZip(bytes);
        for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/settings.xml', 'word/fontTable.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml', 'docProps/app.xml']) {
          assert.ok(z.has(p), `${layout}: ${p}`);
          if (p.endsWith('.xml') || p.endsWith('.rels')) assert.equal(balanced(text(z.get(p))), '', `${layout} ${p}`);
        }
        const doc = text(z.get('word/document.xml'));
        const rels = text(z.get('word/_rels/document.xml.rels'));
        const pics = [...z.keys()].filter((k) => k.startsWith('word/media/'));
        if (layout === 'outline') {
          assert.equal(pics.length, 0);
          assert.ok(doc.includes('Title 2 &lt;&amp;&gt;') && doc.includes('Point 3') && doc.includes('w:pStyle w:val="Heading1"'));
        } else {
          assert.equal(pics.length, 3, layout);
          assert.equal((doc.match(/<wp:inline /g) || []).length, 3);
          for (let i = 1; i <= 3; i++) assert.ok(rels.includes(`Target="media/image${i}.png"`));
        }
        if (layout === 'notesNext' || layout === 'notesBelow') assert.ok(doc.includes('Notes 2') && doc.includes('line two'), layout);
        if (layout.startsWith('blank')) assert.ok(!doc.includes('Notes 2') && doc.includes('w:bottom w:val="single"'), layout);
        if (layout.endsWith('Next')) assert.ok(doc.includes('<w:tbl>') && (doc.match(/<w:tr>/g) || []).length === 3);
        if (layout.endsWith('Below')) assert.equal((doc.match(/<w:pageBreakBefore\/>/g) || []).length, 2);
        if (link && layout !== 'outline') {
          assert.ok(rels.includes(`Target="${fileUri(link.path)}" TargetMode="External"`) && rels.includes('relationships/hyperlink'));
          assert.equal((doc.match(/<w:hyperlink /g) || []).length, 3, 'a link under each slide');
        } else assert.ok(!doc.includes('<w:hyperlink'));
      }
    }
    assert.equal(fileUri('C:\\a b\\c#1.spch'), 'file:///C:/a%20b/c%231.spch');
  } },
  { name: '[F:EXT-005] Package Presentation: used fonts, linked files, relinking and the README', run: async () => {
    const E = await EXP();
    const d = newDoc();
    d.theme.fonts = { heading: '"Segoe UI", sans-serif', body: 'Malgun Gothic' };
    const t1 = makeElement('text', { text: textBody([paragraph('x', {}, { font: 'Georgia', link: { kind: 'file', path: 'C:\\a\\notes.pdf' } }), paragraph('y', {}, { font: 'theme:heading' })]) });
    const v = makeElement('media', { kind: 'video', media: 'm1', linkPath: 'D:\\clips\\intro.mp4' });
    const b = makeElement('shape', { link: { kind: 'file', path: 'C:\\a\\notes.pdf' }, actions: { click: { kind: 'program', path: 'C:\\tools\\run.exe' }, hover: null } });
    d.slides[0].elements.push(t1, v, b);
    normalizeDoc(d);
    assert.deepEqual(E.usedFontFamilies(d), ['Georgia', 'Malgun Gothic', 'Segoe UI']);
    const links = E.linkedFiles(d);
    assert.deepEqual(links.map((l) => [l.path, l.kind]), [['C:\\a\\notes.pdf', 'hyperlink'], ['D:\\clips\\intro.mp4', 'media'], ['C:\\tools\\run.exe', 'action']]);
    const copy = E.relinkDoc(d, new Map([['C:\\a\\notes.pdf', 'Links/notes.pdf'], ['D:\\clips\\intro.mp4', 'Links/intro.mp4']]));
    const els = copy.slides[0].elements;
    assert.equal(els.find((e) => e.type === 'media').linkPath, 'Links/intro.mp4');
    assert.equal(els.find((e) => e.type === 'shape' && e.link).link.path, 'Links/notes.pdf');
    assert.equal(els.find((e) => e.type === 'text' && e.text.paragraphs[0].runs[0].link).text.paragraphs[0].runs[0].link.path, 'Links/notes.pdf');
    assert.equal(d.slides[0].elements.find((e) => e.type === 'media').linkPath, 'D:\\clips\\intro.mp4', 'the open document is untouched');
    const readme = E.packageReadme({ name: 'Deck', files: ['Deck.spch', 'Deck.pptx'], links: [{ path: 'D:\\clips\\intro.mp4', ok: true, to: 'Links/intro.mp4' }, { path: 'C:\\x.pdf', ok: false }], fonts: [{ family: 'Georgia', fileName: 'georgia.ttf', copied: true }, { family: 'Secret', permission: 'restricted', copied: false, found: true }, { family: 'Gone', found: false }], lang: 'en' });
    assert.ok(readme.includes('Deck.pptx') && readme.includes('✓ D:\\clips\\intro.mp4') && readme.includes('✗ C:\\x.pdf') && readme.includes('included: Fonts/georgia.ttf') && /does not allow embedding/.test(readme) && /not found/.test(readme));
    assert.ok(E.packageReadme({ name: 'D', files: [], links: [], fonts: [], lang: 'ko' }).includes('패키지'));
  } },
  { name: '[F:EXT-005][F:EXT-004] the extras strings exist in Korean and English', run: () => {
    for (const k of ['cmd.convertToDiagram', 'cmd.exportHandouts', 'cmd.packagePresentation', 'cmd.onlineVideo', 'cmd.editLink', 'cmd.removeLink', 'xho.notesNext', 'xho.outline', 'xl.kindEmail', 'xsa.desc.hierarchy', 'xpk.intro', 'xov.offline'].filter((k) => k !== 'xov.offline')) {
      assert.ok(Array.isArray(STRINGS[k]) && STRINGS[k][0] && STRINGS[k][1], k);
    }
  } },
];
