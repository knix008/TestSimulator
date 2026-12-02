// Unit tests of the package "limits": vector XPS helpers (path data, colours, font obfuscation and
// coverage), the New Window operation diffs, diagram graphic assistant placement, the embedded-presentation
// model, and (MSM_NET=1 only) online-video posters from the real providers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePath, cmdsToXaml, pathToXaml, transformCmds, xamlColor, obfuscateFont, fontGuidName, cmapCovers, familyList, fontStore } from '../../src/js/limits/xpsVector.js';
import { diffSnapshots, applyDiff, emptyDiff } from '../../src/js/limits/editWindow.js';
import { History } from '../../src/js/core/history.js';
import { buildDiagram } from '../../src/js/extras/diagram.js';
import { relayout, nodesOf } from '../../src/js/textmore/diagramOps.js';
import { newDoc, makeElement, normalizeDoc } from '../../src/js/core/model.js';
import { fontInfo } from '../../src/js/designfile/fontEmbed.js';
import { parseVideoInput, thumbnailUrls, oembedUrl } from '../../src/js/extras/extrasModel.js';
import { STRINGS } from '../../src/js/core/strings.js';

const smartDoc = () => {
  const nodes = [{ text: 'Root', level: 0 }, { text: 'Helper', level: 1, assistant: true }, { text: 'A', level: 1 }, { text: 'B', level: 1 }];
  const g = buildDiagram('orgChart', nodes, { x: 0, y: 0, w: 900, h: 500 });
  g.diagram.assist = [1];
  return relayout(g, nodesOf(g));
};

export const tests = [
  { name: '[F:LIM-002] XPS path data: SVG commands (relative, H/V, S/T, arcs) → absolute XAML geometry with the fill rule', run() {
    assert.deepEqual(parsePath('M10 10 h20 v5 l-5 5 z'), [['M', 10, 10], ['L', 30, 10], ['L', 30, 15], ['L', 25, 20], ['Z']]);
    const s = parsePath('M0,0 C10,0 20,10 20,20 S30,40 40,40 Q50,50 60,40 T80,40 A5,5 0 0,1 90,40');
    assert.deepEqual(s.map((c) => c[0]), ['M', 'C', 'C', 'Q', 'Q', 'A']);
    assert.deepEqual(s[2].slice(1, 3), [20, 30], 'S reflects the last control point');
    assert.deepEqual(s[4].slice(1, 3), [70, 30], 'T reflects the last quad control point');
    assert.equal(pathToXaml('M1e1,2 L3-4z'), 'F1 M 10,2 L 3,-4 Z');
    assert.ok(pathToXaml('M0 0L1 1', true).startsWith('F0 '), 'even-odd');
    assert.equal(cmdsToXaml([]), '');
    const moved = transformCmds([['M', 0, 0], ['L', 10, 0], ['A', 5, 5, 0, 0, 1, 20, 0]], { a: 2, b: 0, c: 0, d: 3, e: 1, f: 1 });
    assert.deepEqual(moved[1], ['L', 21, 1]);
    assert.deepEqual(moved[2].slice(1, 3), [10, 15], 'arc radii scale');
  } },
  { name: '[F:LIM-002] XPS colours: rgb()/rgba()/#hex with opacity → #AARRGGBB, transparent → none', run() {
    assert.equal(xamlColor('rgb(255, 0, 16)'), '#FFFF0010');
    assert.equal(xamlColor('rgba(0, 0, 0, 0.5)'), '#80000000');
    assert.equal(xamlColor('#0f0', 0.5), '#8000FF00');
    assert.equal(xamlColor('#11223344'), '#44112233');
    assert.equal(xamlColor('none'), null);
    assert.equal(xamlColor('rgba(1,2,3,0)'), null);
  } },
  { name: '[F:LIM-002] XPS font obfuscation (§9.1.7.3): the first 32 bytes XOR the GUID bytes in reverse; twice = the original', run() {
    const guid = 'B03B02F5-8F9C-4AC8-AC4F-AF2B0CDB0E5F';
    const font = Uint8Array.from({ length: 64 }, (_, i) => i);
    const o = obfuscateFont(font, guid);
    // key[15] (last GUID byte 0x5F) goes with byte 0, key[0] (0xB0) with byte 15, then again from 16
    assert.equal(o[0], 0 ^ 0x5f);
    assert.equal(o[1], 1 ^ 0x0e);
    assert.equal(o[15], 15 ^ 0xb0);
    assert.equal(o[16], 16 ^ 0x5f);
    assert.equal(o[40], 40, 'bytes after 32 unchanged');
    assert.deepEqual([...obfuscateFont(o, guid)], [...font]);
    assert.match(fontGuidName(), /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);
    assert.throws(() => obfuscateFont(font, 'nope'));
  } },
  { name: '[F:LIM-002] XPS fonts: cmap coverage picks the face that has every character, Restricted License fonts are not embedded', async run() {
    const arial = 'C:/Windows/Fonts/arial.ttf', malgun = 'C:/Windows/Fonts/malgun.ttf';
    assert.deepEqual(familyList('"Malgun Gothic", sans-serif').slice(0, 2), ['Malgun Gothic', 'Segoe UI']);
    if (!fs.existsSync(arial) || !fs.existsSync(malgun)) return;   // font files of this OS only
    const a = new Uint8Array(fs.readFileSync(arial)), m = new Uint8Array(fs.readFileSync(malgun));
    assert.ok(cmapCovers(a)('A'.codePointAt(0)) && !cmapCovers(a)('한'.codePointAt(0)));
    assert.ok(cmapCovers(m)('한'.codePointAt(0)));
    const st = fontStore(async (fams) => [{ family: 'Arial', bytes: a }, { family: 'Malgun Gothic', bytes: m }].filter((f) => fams.includes(f.family)), { fontInfo });
    await st.load(['Arial', 'Malgun Gothic']);
    const latin = st.pick(['Arial', 'Malgun Gothic'], false, false, 'Hello');
    const korean = st.pick(['Arial', 'Malgun Gothic'], true, false, '안녕');
    assert.ok(latin && korean && latin.uri !== korean.uri, 'Korean text falls through to a face that has it');
    assert.equal(korean.sim, 'BoldSimulation', 'no bold face given → simulated');
    assert.equal(st.parts.length, 2);
    assert.match(st.parts[0].name, /^Documents\/1\/Resources\/Fonts\/[0-9A-F-]{36}\.odttf$/);
    // restricted: fsType 2
    const r = new Uint8Array(a);
    const n = (r[4] << 8) | r[5];
    for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (String.fromCharCode(...r.subarray(o, o + 4)) === 'OS/2') { const off = (r[o + 8] << 24 >>> 0) + (r[o + 9] << 16) + (r[o + 10] << 8) + r[o + 11]; r[off + 8] = 0; r[off + 9] = 2; } }
    const st2 = fontStore(async () => [{ family: 'X', bytes: r }], { fontInfo });
    await st2.load(['X']);
    assert.equal(st2.pick(['X'], false, false, 'A'), null);
  } },
  { name: '[F:LIM-001] New Window operations: slide-granular diffs; edits on different slides from two windows both survive', run() {
    const d = normalizeDoc(newDoc());
    d.slides.push({ ...JSON.parse(JSON.stringify(d.slides[0])), id: 's2' });
    const h = new History();
    const s0 = h.snapshot(d);
    // window 2 edits slide 1, window 1 (main) edits slide s2 meanwhile
    const w2 = JSON.parse(JSON.stringify(d)); w2.slides[0].notes = 'from window 2';
    const diff = diffSnapshots(s0, h.snapshot(w2));
    assert.deepEqual(Object.keys(diff.slides), [d.slides[0].id]);
    assert.equal(diff.meta, null);
    assert.equal(diff.order, null, 'order unchanged → not sent');
    const main = JSON.parse(JSON.stringify(d)); main.slides[1].notes = 'from main';
    const merged = applyDiff(main, diff);
    assert.equal(merged.slides[0].notes, 'from window 2');
    assert.equal(merged.slides[1].notes, 'from main');
    // a new slide + a title change
    const w3 = JSON.parse(JSON.stringify(d)); w3.slides.splice(1, 0, { ...JSON.parse(JSON.stringify(d.slides[0])), id: 'sNew' }); w3.title = 'T';
    const d3 = diffSnapshots(s0, h.snapshot(w3));
    assert.deepEqual(d3.order, [d.slides[0].id, 'sNew', 's2']);
    assert.ok(d3.meta && JSON.parse(d3.meta).title === 'T');
    const m3 = applyDiff(main, d3);
    assert.deepEqual(m3.slides.map((s) => s.id), [d.slides[0].id, 'sNew', 's2']);
    assert.equal(m3.slides[2].notes, 'from main');
    assert.ok(emptyDiff(diffSnapshots(s0, h.snapshot(d))));
    // a slide added in the main window meanwhile is kept by a diff that reorders without it
    const main2 = JSON.parse(JSON.stringify(d)); main2.slides.push({ ...JSON.parse(JSON.stringify(d.slides[0])), id: 'sMain' });
    const m4 = applyDiff(main2, { ...d3, removed: [] });
    assert.ok(m4.slides.some((s) => s.id === 'sMain'));
  } },
  { name: '[F:LIM-003] Diagram graphic hierarchy: an assistant sits one row below its parent beside its line, the other children one row lower; connectors join them', run() {
    const g = smartDoc();
    const box = (t) => g.children.find((c) => c.text?.paragraphs?.[0]?.runs?.[0]?.text === t);
    const root = box('Root'), helper = box('Helper'), a = box('A'), b = box('B');
    assert.ok(helper.saAssistant, 'marked as the assistant');
    assert.ok(helper.y > root.y + root.h - 1 && a.y > helper.y + helper.h - 1, 'rows: root, assistant, children');
    assert.equal(a.y, b.y);
    const line = root.x + root.w / 2;
    assert.ok(helper.x + helper.w < line + 1 || helper.x > line - 1, 'beside the parent line (not under it)');
    assert.ok(helper.x + helper.w / 2 < line, 'left of the line (the first assistant goes left, as the OOXML layout puts it)');
    assert.ok(!helper.line?.dash || helper.line.dash === 'solid', 'drawn as a normal box, not a dashed child');
    const lines = g.children.filter((c) => c.type === 'line');
    assert.ok(lines.some((l) => Math.abs(l.x - line) < 1 && l.w < 1 && l.y <= root.y + root.h + 1), 'vertical line down from the parent');
    assert.ok(lines.some((l) => l.h < 1 && Math.abs(l.y - (helper.y + helper.h / 2)) < 1), 'horizontal line to the assistant');
    assert.deepEqual(g.diagram.assist, [1]);
    // horizontal hierarchy too
    const nodes = [{ text: 'R', level: 0 }, { text: 'H', level: 1, assistant: true }, { text: 'C', level: 1 }];
    const hg = buildDiagram('horizontalHierarchy', nodes, { x: 0, y: 0, w: 900, h: 500 });
    const hb = (t) => hg.children.find((c) => c.text?.paragraphs?.[0]?.runs?.[0]?.text === t);
    assert.ok(hb('H').x > hb('R').x && hb('C').x > hb('H').x, 'columns: root, assistant, children');

  } },
  { name: '[F:LIM-004] Paste Options › Embed: an embedded-presentation attachment (embedKind presentation) is a model element type', run() {
    const el = makeElement('attachment', { embedKind: 'presentation', fileName: 'x.pptx' });
    assert.equal(el.embedKind, 'presentation');
    assert.equal(makeElement('attachment', {}).embedKind, null);
  } },
  { name: '[F:LIM-004] limits strings exist in Korean and English', run() {
    for (const k of Object.keys(STRINGS).filter((x) => x.startsWith('lim.'))) assert.ok(STRINGS[k][0] && STRINGS[k][1], k);
    assert.ok(STRINGS['lim.openEmbedded']);
  } },
  { name: '[F:LIM-008] online video posters from the real providers (MSM_NET=1 only)', async run() {
    if (process.env.MSM_NET !== '1') return;   // network test: opt in
    const yt = parseVideoInput('https://www.youtube.com/watch?v=jNQXAC9IVRw');
    const meta = await (await fetch(oembedUrl(yt))).json();
    assert.ok(meta.title && meta.thumbnail_url, 'video-sharing site oEmbed title + thumbnail');
    const img = await fetch(thumbnailUrls(yt)[1]);
    assert.ok(img.ok && /^image\//.test(img.headers.get('content-type') || ''), 'video-sharing site thumbnail image');
    assert.ok((await img.arrayBuffer()).byteLength > 1200);
    const vm = parseVideoInput('https://vimeo.com/76979871');
    const vmeta = await (await fetch(oembedUrl(vm))).json();
    assert.ok(vmeta.thumbnail_url, 'second video-sharing site oEmbed thumbnail');
  } },
];
