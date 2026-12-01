// Unit tests for package pptx: the wasm core's open / exportAs / detect ops (coreWasm.js) —
// .pptx / .ppsx / .potx / password-protected .pptx / .odp, embedded chart workbooks, comments,
// custom shows, SmartArt groups — and the DOM-free parts of io/formats.js.
import { loadCore } from '../../src/js/io/coreWasm.js';
import { encodeBundle, decodeBundle } from '../../src/js/io/bundle.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
const run = (text, size = 24) => ({ text, size });
const para = (text) => ({ align: 'left', level: 0, bullet: null, lineHeight: 1.2, spaceBefore: 0, spaceAfter: 0, runs: [run(text)] });
const body = (...ps) => ({ paragraphs: ps, vAlign: 'top', inset: { l: 10, t: 6, r: 10, b: 6 }, autofit: 'none', wrap: true, columns: 1 });
const base = (id, type, x, y, w, h) => ({ id, type, name: '', x, y, w, h, rot: 0, flipH: false, flipV: false, opacity: 1, locked: false, hidden: false });
const KINDS = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'radar'];

function doc() {
  return {
    format: 'myspeech', version: 1, id: 'd1', title: 'Pptx package', author: 'test',
    created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T00:00:00.000Z', size: { w: 1280, h: 720, preset: '16:9' },
    theme: { id: 't', name: 'T', colors: { bg: '#ffffff', text: '#111111', title: '#222222', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', link: '#0563c1' }, fonts: { heading: 'Arial', body: 'Arial' }, background: { type: 'solid', color: '#ffffff' } },
    master: { background: null, elements: [] }, sections: [{ id: 'g1', name: 'Part 1', start: 's1' }],
    slides: [
      { id: 's1', layout: 'title', background: null, hidden: false, hideMaster: false,
        elements: [
          { ...base('e1', 'text', 100, 100, 1000, 120), placeholder: 'title', fill: { type: 'none' }, text: body(para('Package 안녕')) },
          { ...base('e2', 'image', 600, 300, 100, 100), media: 'm1', crop: { l: 0, t: 0, r: 0, b: 0 }, filters: {}, radius: 0, line: null, mask: null },
          { ...base('g1', 'group', 100, 300, 400, 100), name: 'SmartArt process', children: [
            { ...base('g1a', 'shape', 100, 300, 180, 100), shape: 'roundRect', adj: null, fill: { type: 'solid', color: 'theme:accent1' }, line: null, text: body(para('A')) },
            { ...base('g1b', 'shape', 320, 300, 180, 100), shape: 'roundRect', adj: null, fill: { type: 'solid', color: 'theme:accent2' }, line: null, text: body(para('B')) }] },
        ],
        notes: 'Note one', transition: { effect: 'fade', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } }, animations: [],
        comments: [{ id: 'k1', author: 'Kim', text: 'Looks good', time: '2026-11-30T09:00:00.000Z', x: 50, y: 60 }] },
      { id: 's2', layout: 'blank', background: null, hidden: true, hideMaster: false,
        elements: KINDS.map((k, i) => ({ ...base(`c${i}`, 'chart', 20 + (i % 4) * 310, 20 + Math.floor(i / 4) * 340, 300, 320), chart: { kind: k, categories: k === 'scatter' ? ['1', '2', '3'] : ['A', 'B', 'C'], series: [{ name: 'S1', values: [1, 2, 3] }, { name: 'S2', values: [3, 2, 1] }], title: k, legend: 'bottom', labels: false, stacked: false, gridlines: true } })),
        notes: '', transition: { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } }, animations: [], comments: [] },
    ],
    media: { m1: { mime: 'image/png', name: 'red.png' } },
    settings: { loop: false, kiosk: false, showNotesFont: 18, usePresenter: true },
    customShows: [{ id: 'cs1', name: 'Only the title', slides: ['s1'] }],
  };
}
const bundle = () => encodeBundle({ json: JSON.stringify(doc()), media: [{ id: 'm1', mime: 'image/png', data: PNG }] });
const openDoc = (core, bytes, password = '') => JSON.parse(decodeBundle(core.open(bytes, { password })).json);

export const tests = [
  {
    name: 'exportAs pptx / ppsx / potx: detect, _source and the round trip of extras',
    run: async () => {
      const core = await loadCore();
      for (const format of ['pptx', 'ppsx', 'potx']) {
        const bytes = core.exportAs(bundle(), { format });
        assert(core.detect(bytes) === 'pptx', `${format}: detect`);
        const d = openDoc(core, bytes);
        assert(d._source.format === format, `${format}: _source.format ${d._source.format}`);
        assert(d._source.slideshow === (format === 'ppsx') && d._source.template === (format === 'potx'), `${format}: flags`);
        assert(d.slides.length === 2 && d.slides[1].hidden === true, `${format}: slides`);
        assert(d.slides[0].notes === 'Note one', `${format}: notes`);
        assert(d.slides[0].comments[0].author === 'Kim' && d.slides[0].comments[0].text === 'Looks good', `${format}: comments`);
        assert(d.customShows[0].name === 'Only the title' && d.customShows[0].slides[0] === d.slides[0].id, `${format}: custom show`);
        assert(d.sections[0].name === 'Part 1', `${format}: sections`);
      }
    },
  },
  {
    name: 'charts: all 8 kinds round-trip and carry an embedded workbook',
    run: async () => {
      const core = await loadCore();
      const bytes = core.exportAs(bundle(), { format: 'pptx' });
      const text = new TextDecoder('latin1').decode(bytes);
      assert((text.match(/ppt\/embeddings\/Microsoft_Excel_Worksheet\d\.xlsx/g) || []).length >= 8, 'embedded workbooks');
      const d = openDoc(core, bytes);
      const charts = d.slides[1].elements.filter((e) => e.type === 'chart');
      assert(charts.map((c) => c.chart.kind).join() === KINDS.join(), `kinds ${charts.map((c) => c.chart.kind)}`);
      for (const c of charts) assert(c.chart.series.length === 2 && c.chart.series[1].values[0] === 3, `${c.chart.kind} values`);
    },
  },
  {
    name: 'password-protected pptx: required / wrong / right password',
    run: async () => {
      const core = await loadCore();
      const bytes = core.exportAs(bundle(), { format: 'pptx', password: 'pa55 word' });
      assert(bytes[0] === 0xd0 && bytes[1] === 0xcf, 'compound file');
      assert(core.detect(bytes) === 'encrypted', 'detect');
      let e1 = ''; try { core.open(bytes); } catch (e) { e1 = e.message; }
      assert(e1.startsWith('E_PASSWORD_REQUIRED'), e1);
      let e2 = ''; try { core.open(bytes, { password: 'nope' }); } catch (e) { e2 = e.message; }
      assert(e2.startsWith('E_PASSWORD_WRONG'), e2);
      const d = openDoc(core, bytes, 'pa55 word');
      assert(d._source.encrypted === true && d.slides.length === 2, 'decrypted');
    },
  },
  {
    name: 'OpenDocument (.odp): export and import',
    run: async () => {
      const core = await loadCore();
      const bytes = core.exportAs(bundle(), { format: 'odp' });
      assert(core.detect(bytes) === 'odp', 'detect');
      const head = new TextDecoder().decode(bytes.subarray(0, 120));
      assert(head.includes('mimetypeapplication/vnd.oasis.opendocument.presentation'), 'mimetype first and stored');
      const d = openDoc(core, bytes);
      assert(d._source.format === 'odp', 'source');
      assert(d.slides.length === 2 && d.slides[0].notes === 'Note one' && d.slides[1].hidden, 'slides, notes, hidden');
      assert(d.slides[0].elements.some((e) => e.placeholder === 'title' && e.text.paragraphs[0].runs[0].text === 'Package 안녕'), 'title text');
      assert(d.slides[1].elements.filter((e) => e.type === 'chart').length === 8, 'charts');
      const enc = core.exportAs(bundle(), { format: 'odp', password: 'x' });
      let err = ''; try { core.open(enc); } catch (e) { err = e.message; }
      assert(err.startsWith('E_PASSWORD_REQUIRED'), `odp password: ${err}`);
      assert(openDoc(core, enc, 'x').slides.length === 2, 'protected odp opens');
    },
  },
  {
    name: 'open() also unpacks .myspeech and rejects other files',
    run: async () => {
      const core = await loadCore();
      const ms = core.pack(bundle());
      assert(core.detect(ms) === 'myspeech', 'detect myspeech');
      const d = openDoc(core, ms);
      assert(d.title === 'Pptx package' && !d._source, 'myspeech has no _source');
      let err = ''; try { core.open(new TextEncoder().encode('hello')); } catch (e) { err = e.message; }
      assert(/not a presentation/.test(err), err);
    },
  },
  {
    name: 'formats.js: open extensions and the password error test',
    run: async () => {
      globalThis.document ||= undefined;
      const src = await (await import('node:fs/promises')).readFile(new URL('../../src/js/io/formats.js', import.meta.url), 'utf8');
      const re = /OPEN_RE = (\/.*\/i);/.exec(src);
      assert(re, 'OPEN_RE');
      const OPEN_RE = eval(re[1]);
      for (const n of ['a.pptx', 'b.PPSX', 'c.potx', 'd.odp', 'e.ppt', 'f.myspeech']) assert(OPEN_RE.test(n), n);
      assert(!OPEN_RE.test('x.docx'), 'docx');
      assert(/E_PASSWORD_\(REQUIRED\|WRONG\)/.test(src), 'password error codes');
    },
  },
];
