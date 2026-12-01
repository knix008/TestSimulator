// Unit tests for the wasm core (src/wasm/myspeech_core.wasm via src/js/io/coreWasm.js) and
// the pure JS bundle codec (src/js/io/bundle.js). No framework: throw on failure.
import { loadCore } from '../../src/js/io/coreWasm.js';
import { encodeBundle, decodeBundle } from '../../src/js/io/bundle.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eqBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// 1×1 red PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));

const run = (text, size = 24) => ({ text, size });
const para = (text, extra = {}) => ({ align: 'left', level: 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, runs: [run(text)], ...extra });
const body = (...ps) => ({ paragraphs: ps, vAlign: 'top', inset: { l: 10, t: 6, r: 10, b: 6 }, autofit: 'none', wrap: true, columns: 1 });
const base = (id, type, x, y, w, h) => ({ id, type, name: '', x, y, w, h, rot: 0, flipH: false, flipV: false, opacity: 1, locked: false, hidden: false });

function smallDoc() {
  return {
    format: 'myspeech', version: 1, id: 'd1', title: 'Wasm test', author: 'test',
    created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T00:00:00.000Z',
    size: { w: 1280, h: 720, preset: '16:9' },
    theme: { id: 't', name: 'T', colors: { bg: '#ffffff', text: '#111111', title: '#222222', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', link: '#0563c1' }, fonts: { heading: 'Arial', body: 'Arial' }, background: { type: 'solid', color: '#ffffff' } },
    master: { background: null, elements: [] },
    sections: [],
    slides: [
      {
        id: 's1', layout: 'title', background: null, hidden: false, hideMaster: false,
        elements: [
          { ...base('e1', 'text', 100, 200, 1080, 120), placeholder: 'title', fill: { type: 'none' }, text: body(para('Hello 안녕')) },
          { ...base('e2', 'shape', 100, 400, 300, 150), shape: 'ellipse', adj: null, fill: { type: 'solid', color: 'theme:accent2' }, line: { color: '#000000', width: 2, dash: 'solid', head: 'none', tail: 'none' }, text: null },
          { ...base('e3', 'image', 600, 400, 100, 100), media: 'm1', crop: { l: 0, t: 0, r: 0, b: 0 }, filters: {}, radius: 0, line: null, mask: null },
        ],
        notes: 'Speaker note', transition: { effect: 'fade', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } },
        animations: [{ id: 'a1', target: 'e2', kind: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0, repeat: 1, byParagraph: false }],
        comments: [],
      },
      {
        id: 's2', layout: 'blank', background: { type: 'solid', color: '#202020' }, hidden: true, hideMaster: false,
        elements: [{ ...base('e4', 'chart', 100, 100, 600, 400), chart: { kind: 'column', categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }], title: 'C', legend: 'bottom', labels: false, stacked: false, gridlines: true } }],
        notes: '', transition: { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } }, animations: [], comments: [],
      },
    ],
    media: { m1: { mime: 'image/png', name: 'red.png' } },
    settings: { loop: false, kiosk: false, showNotesFont: 18, usePresenter: true },
  };
}

const smallBundle = () => encodeBundle({ json: JSON.stringify(smallDoc()), media: [{ id: 'm1', mime: 'image/png', data: PNG }] });

export const tests = [
  {
    name: 'bundle.js encodes and decodes the documented format',
    run: async () => {
      const u8 = smallBundle();
      assert(String.fromCharCode(...u8.subarray(0, 4)) === 'MSPB', 'magic');
      const b = decodeBundle(u8);
      assert(JSON.parse(b.json).title === 'Wasm test', 'json');
      assert(b.media.length === 1 && b.media[0].id === 'm1' && b.media[0].mime === 'image/png' && eqBytes(b.media[0].data, PNG), 'media');
      let threw = false;
      try { decodeBundle(u8.subarray(0, u8.length - 3)); } catch { threw = true; }
      assert(threw, 'truncated bundle must throw');
    },
  },
  {
    name: 'wasm pack and unpack round trip',
    run: async () => {
      const core = await loadCore();
      const input = smallBundle();
      const zip = core.pack(input);
      assert(zip[0] === 0x50 && zip[1] === 0x4b, 'zip signature');
      assert(new TextDecoder().decode(zip.subarray(30, 38)) === 'mimetype', 'mimetype first');
      const back = decodeBundle(core.unpack(zip));
      const orig = decodeBundle(input);
      assert(back.json === orig.json, 'json survives');
      assert(back.media.length === 1 && eqBytes(back.media[0].data, PNG) && back.media[0].mime === 'image/png', 'media survives');
    },
  },
  {
    name: 'wasm PPTX export and import round trip',
    run: async () => {
      const core = await loadCore();
      const pptx = core.exportPptx(smallBundle());
      assert(pptx.length > 1000 && pptx[0] === 0x50, 'pptx is a zip');
      const b = decodeBundle(core.importPptx(pptx));
      const doc = JSON.parse(b.json);
      assert(doc.format === 'myspeech' && doc.slides.length === 2, `slides ${doc.slides?.length}`);
      const [s1, s2] = doc.slides;
      assert(s1.notes === 'Speaker note', 'notes');
      assert(s2.hidden === true, 'hidden slide');
      assert(s1.elements.map((e) => e.type).join() === 'text,shape,image', `types ${s1.elements.map((e) => e.type)}`);
      const title = s1.elements[0];
      assert(title.placeholder === 'title' && title.text.paragraphs[0].runs[0].text === 'Hello 안녕', 'title text');
      assert(Math.abs(s1.elements[1].x - 100) <= 1 && Math.abs(s1.elements[1].w - 300) <= 1, 'shape position');
      assert(s1.elements[1].fill.color === 'theme:accent2', 'theme fill');
      const img = s1.elements[2];
      const media = b.media.find((m) => m.id === img.media);
      assert(media && eqBytes(media.data, PNG) && doc.media[img.media].mime === 'image/png', 'image media');
      assert(s1.transition.effect === 'fade' && s1.animations.length === 1 && s1.animations[0].target === s1.elements[1].id, 'transition + animation');
      const ch = s2.elements[0].chart;
      assert(ch.kind === 'column' && ch.series[0].values.join() === '1,2' && ch.categories.join() === 'A,B', 'chart data');
    },
  },
  {
    name: 'wasm errors become thrown Errors with the core message',
    run: async () => {
      const core = await loadCore();
      let msg = '';
      try { core.importPptx(new TextEncoder().encode('definitely not a pptx')); } catch (e) { msg = e.message; }
      assert(/not a PowerPoint file/.test(msg), `message: ${msg}`);
      msg = '';
      try { core.pack(new Uint8Array([1, 2, 3])); } catch (e) { msg = e.message; }
      assert(/bundle/.test(msg), `message: ${msg}`);
      // still usable afterwards
      assert(core.pack(smallBundle()).length > 0, 'core still works');
    },
  },
];
