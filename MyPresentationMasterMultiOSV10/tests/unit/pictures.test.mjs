// Pictures package: the pixel pipeline (corrections, colour, recolor, artistic effects,
// transparency), GrabCut background removal (BK max-flow), picture styles, crop / compress
// plans and the Photo Album builder. DOM-free modules only.
import assert from 'node:assert/strict';
import * as F from '../../src/js/pictures/picfx.js';
import { maxflowGrid, grabCut, gridNeighbours } from '../../src/js/pictures/segment.js';
import { PICTURE_STYLES, stylePatch, EFFECT_PRESETS } from '../../src/js/pictures/picStyles.js';
import { compressPlan, remapPoint, buildAlbum, rebuildAlbum, ALBUM_LAYOUTS } from '../../src/js/pictures/picModel.js';
import { applyDeckTheme } from '../../src/js/core/model.js';
import { DECK_THEMES } from '../../src/js/core/deckThemes.js';
import { translatePath, compoundStrokes, maskGeometry } from '../../src/js/pictures/picRender.js';

function img(w, h, fn) {
  const im = F.makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b, a = 255] = fn(x, y); const j = (y * w + x) * 4; im.data[j] = r; im.data[j + 1] = g; im.data[j + 2] = b; im.data[j + 3] = a; }
  return im;
}
const at = (im, x, y) => { const j = (y * im.width + x) * 4; return [...im.data.slice(j, j + 4)]; };
const circle = (w, h, rnd = F.prng(3)) => img(w, h, (x, y) => ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (h * 0.3) ** 2 ? [200 + rnd() * 40, 40 + rnd() * 30, 40 + rnd() * 20] : [30 + rnd() * 40, 120 + rnd() * 60, 160 + rnd() * 60]));

export const tests = [
  { name: 'needsFx / picKey: defaults need nothing, any change gives a new key, theme colours count', run: () => {
    const e = { type: 'image', media: 'm1', pic: null };
    assert.equal(F.needsFx(e), false);
    assert.equal(F.picKey(e, {}), '');
    e.pic = { ...F.PIC_DEFAULTS };
    assert.equal(F.needsFx(e), false);
    e.pic = { brightness: 20 };
    const k1 = F.picKey(e, {});
    assert.ok(k1);
    e.pic = { brightness: 20, contrast: 10 };
    assert.notEqual(F.picKey(e, {}), k1);
    e.pic = { recolor: { kind: 'duotone', color: 'theme:accent1', tone: 'dark' } };
    assert.notEqual(F.picKey(e, { accent1: '#ff0000' }), F.picKey(e, { accent1: '#00ff00' }));
  } },
  { name: 'brightness / contrast LUT: 0 is identity, +brightness lifts, +contrast spreads', run: () => {
    const id = F.bcLut(0, 0);
    for (let v = 0; v < 256; v++) assert.equal(id[v], v);
    const b = F.bcLut(40, 0);
    assert.ok(b[100] > 140 && b[255] === 255);
    const c = F.bcLut(0, 50);
    assert.ok(c[64] < 64 && c[192] > 192);
    const lc = F.bcLut(0, -100);
    assert.ok(Math.abs(lc[0] - 128) <= 1 && Math.abs(lc[255] - 128) <= 1);
  } },
  { name: 'colour: saturation 0 and grayscale give grey; sepia, washout, black & white, duotone', run: () => {
    const base = () => img(4, 1, (x) => [[255, 0, 0], [0, 128, 255], [30, 200, 60], [10, 10, 10]][x]);
    const s0 = F.applyColor(base(), F.normPic({ saturation: 0 }), {});
    for (let x = 0; x < 4; x++) { const [r, g, b] = at(s0, x, 0); assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1); }
    const sep = F.applyColor(base(), F.normPic({ recolor: { kind: 'sepia' } }), {});
    const [r, g, b] = at(sep, 2, 0); assert.ok(r > g && g > b);
    const wo = F.applyColor(base(), F.normPic({ recolor: { kind: 'washout' } }), {});
    for (let x = 0; x < 4; x++) assert.ok(at(wo, x, 0)[0] >= 191);
    const bw = F.applyColor(base(), F.normPic({ recolor: { kind: 'bw', level: 50 } }), {});
    for (let x = 0; x < 4; x++) assert.ok([0, 255].includes(at(bw, x, 0)[0]));
    const duo = F.applyColor(base(), F.normPic({ recolor: { kind: 'duotone', dark: '#000080', light: '#ffff00' } }), {});
    const [dr, dg, db] = at(duo, 3, 0);   // L = 10 → 4 % of the way from #000080 to #ffff00
    assert.ok(Math.abs(dr - 10) <= 2 && Math.abs(dg - 10) <= 2 && Math.abs(db - 123) <= 2, `${dr},${dg},${db}`);
    assert.equal(F.recolorPresets().length, 7 + 14);
  } },
  { name: 'temperature: 4700 K is cooler (blue), 11200 K warmer (red), 6500 K neutral', run: () => {
    const n = F.temperatureGains(6500);
    n.forEach((v) => assert.ok(Math.abs(v - 1) < 0.02, String(n)));
    const cool = F.temperatureGains(4700), warm = F.temperatureGains(11200);
    assert.ok(cool[2] > cool[0], `cool ${cool}`);
    assert.ok(warm[0] > warm[2], `warm ${warm}`);
  } },
  { name: 'sharpen raises local contrast, soften lowers it', run: () => {
    const edge = () => img(40, 10, (x) => (x < 20 ? [80, 80, 80] : [170, 170, 170]));
    const s = F.applySharpen(edge(), 80), so = F.applySharpen(edge(), -80);
    assert.ok(at(s, 19, 5)[0] < 80 && at(s, 20, 5)[0] > 170, `sharpen ${at(s, 19, 5)} ${at(s, 20, 5)}`);
    assert.ok(at(so, 19, 5)[0] > 85 && at(so, 20, 5)[0] < 165);
  } },
  { name: 'all 22 artistic effects run, keep the size and change the picture', run: () => {
    assert.ok(F.ARTISTIC.length >= 22);
    const src = circle(80, 60);
    for (const a of F.ARTISTIC) {
      const out = F.applyArtistic(F.cloneImage(src), a.id, 60);
      assert.equal(out.width, 80, a.id); assert.equal(out.height, 60, a.id);
      let diff = 0;
      for (let i = 0; i < out.data.length; i += 4) diff += Math.abs(out.data[i] - src.data[i]) + Math.abs(out.data[i + 1] - src.data[i + 1]);
      assert.ok(diff / (80 * 60) > 2, `${a.id} changed nothing`);
    }
  } },
  { name: 'artistic effects are deterministic (same settings → same pixels in every renderer)', run: () => {
    const src = circle(50, 40);
    for (const id of ['filmGrain', 'glass', 'watercolorSponge', 'pencilGrayscale']) {
      const a = F.applyArtistic(F.cloneImage(src), id, 50), b = F.applyArtistic(F.cloneImage(src), id, 50);
      assert.deepEqual(a.data, b.data, id);
    }
  } },
  { name: 'Set Transparent Color and the alpha tool (contiguous / every matching colour)', run: () => {
    // two blue regions split by a red bar
    const im = img(30, 10, (x) => (x >= 13 && x < 17 ? [220, 30, 30] : [20, 90, 200]));
    const k1 = F.alphaFromColors(im, F.normPic({ transparentColor: { color: '#145ac8', tolerance: 5 } }));
    assert.equal(k1[0], 0); assert.equal(k1[29], 0); assert.equal(k1[15], 1);
    const k2 = F.alphaFromColors(im, F.normPic({ alpha: [{ x: 0, y: 0.5, tolerance: 10, contiguous: true }] }));
    assert.equal(k2[0], 0); assert.equal(k2[29], 1, 'other side kept (not contiguous)');
    const k3 = F.alphaFromColors(im, F.normPic({ alpha: [{ x: 0, y: 0.5, tolerance: 10, contiguous: false }] }));
    assert.equal(k3[29], 0);
  } },
  { name: 'processImage: transparency and a background mask become alpha; the source colours are kept', run: () => {
    const im = img(20, 20, () => [100, 150, 200]);
    const out = F.processImage(F.cloneImage(im), { transparency: 50 }, {});
    assert.ok(Math.abs(at(out, 5, 5)[3] - 128) <= 1);
    const mask = { data: new Uint8Array(100).map((_, i) => (i % 10 < 5 ? 255 : 0)), width: 10, height: 10 };
    const o2 = F.processImage(F.cloneImage(im), { bg: { mask: 'm' } }, { bgMask: mask });
    assert.equal(at(o2, 1, 10)[3], 255); assert.equal(at(o2, 18, 10)[3], 0);
    assert.deepEqual(at(o2, 1, 10).slice(0, 3), [100, 150, 200]);
    assert.ok(F.needsAlpha({ transparency: 10 }, false) && !F.needsAlpha({ brightness: 10 }, false));
  } },
  { name: 'approxCss gives a CSS stand-in while the bitmap is computed', run: () => {
    const css = F.approxCss({ brightness: 20, saturation: 0, transparency: 25 });
    assert.match(css, /brightness\(120%\)/); assert.match(css, /saturate\(0%\)/); assert.match(css, /opacity:0\.75/);
  } },
  { name: 'max-flow: a 2-node chain cuts at the cheaper link; a 1-D grid splits at the weak edge', run: () => {
    // 4 × 1 grid: source on the left node, sink on the right node, weak edge between 1 and 2
    const w = 4, h = 1, nb = gridNeighbours(w, h);
    const tcap = new Float64Array([10, 0, 0, -10]);
    const ncap = new Float64Array(w * 8);
    const setEdge = (p, q, c) => { for (let d = 0; d < 8; d++) { if (nb[p * 8 + d] === q) ncap[p * 8 + d] = c; if (nb[q * 8 + d] === p) ncap[q * 8 + d] = c; } };
    setEdge(0, 1, 5); setEdge(1, 2, 1); setEdge(2, 3, 5);
    const r = maxflowGrid(w, h, tcap, ncap, nb);
    assert.equal(r.flow, 1);
    assert.deepEqual([...r.source], [1, 1, 0, 0]);
  } },
  { name: 'GrabCut separates a red disc from a noisy blue background (auto rectangle)', run: () => {
    const w = 120, h = 90, im = circle(w, h);
    const m = grabCut(im, {});
    let err = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((m[y * w + x] > 0) !== ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (h * 0.3) ** 2)) err++;
    assert.ok(err / (w * h) < 0.02, `error ${err}`);
  } },
  { name: 'GrabCut honours "keep" and "remove" marks (two alike discs: one kept, one removed)', run: () => {
    const w = 100, h = 60;
    // two red discs: mark the right one for removal
    const im = img(w, h, (x, y) => ((x - 25) ** 2 + (y - 30) ** 2 < 144 || (x - 75) ** 2 + (y - 30) ** 2 < 144 ? [210, 40, 40] : [40, 140, 190]));
    const m = grabCut(im, { keep: [[0.25, 0.5, 0.26, 0.5]], remove: [[0.75, 0.5, 0.76, 0.5]], brush: 8 });
    assert.equal(m[30 * w + 25], 255);
    assert.equal(m[30 * w + 75], 0);
  } },
  { name: '28+ picture styles; a style patch resets the other style fields', run: () => {
    assert.ok(PICTURE_STYLES.length >= 28, String(PICTURE_STYLES.length));
    assert.equal(new Set(PICTURE_STYLES.map((s) => s.id)).size, PICTURE_STYLES.length);
    const p = stylePatch(PICTURE_STYLES.find((s) => s.id === 'doubleFrameBlack'));
    assert.equal(p.line.compound, 'dbl'); assert.equal(p.shadow, null); assert.equal(p.mask, null); assert.equal(p.softEdge, 0);
    const so = stylePatch(PICTURE_STYLES.find((s) => s.id === 'softEdgeOval'));
    assert.equal(so.mask, 'ellipse'); assert.ok(so.softEdge > 0); assert.equal(so.line.width, 0);
    assert.equal(EFFECT_PRESETS.length, 12);
  } },
  { name: 'frame geometry: translatePath, compound strokes, diagonal-corner masks', run: () => {
    assert.equal(translatePath('M0 0 L10 0 A5 5 0 0 1 20 5 Z', 2, 3), 'M2 3L12 3A5 5 0 0 1 22 8Z');
    assert.equal(compoundStrokes('dbl', 6).length, 2);
    assert.equal(compoundStrokes('tri', 6).length, 3);
    assert.equal(compoundStrokes(undefined, 6)[0][1], 6);
    assert.match(maskGeometry('round2DiagRect', 100, 80, [0.2, 0]).d, /A16 16/);
    assert.match(maskGeometry('snip2DiagRect', 100, 80, [0, 0.2]).d, /^M0 0L84 0L100 16/);
  } },
  { name: 'Compress plan: target pixels from the shown size and ppi; deleting crops keeps negative (Fit) crops', run: () => {
    const e = { w: 192, h: 144, crop: { l: 0, t: 0, r: 0, b: 0 } };   // 2 × 1.5 in
    const p = compressPlan(e, { w: 2000, h: 1500 }, 96, true);
    assert.equal(p.width, 192); assert.equal(p.height, 144); assert.ok(p.change);
    const p2 = compressPlan({ w: 100, h: 100, crop: { l: 0.5, t: 0, r: 0, b: 0 } }, { w: 400, h: 200 }, 150, true);
    assert.deepEqual(p2.cut, { l: 0.5, t: 0, r: 0, b: 0 });
    assert.equal(p2.crop.l, 0);
    assert.equal(p2.width, Math.round(200 * Math.min(1, (100 / 96 * 150) / 200, (100 / 96 * 150) / 200)));
    const p3 = compressPlan({ w: 100, h: 100, crop: { l: 0, t: -0.25, r: 0, b: -0.25 } }, { w: 300, h: 150 }, 330, true);
    assert.equal(p3.crop.t, -0.25);
    assert.deepEqual(remapPoint(0.75, 0.5, { l: 0.5, t: 0, r: 0, b: 0 }, 0.5, 1), { x: 0.5, y: 0.5 });
    assert.equal(remapPoint(0.25, 0.5, { l: 0.5, t: 0, r: 0, b: 0 }, 0.5, 1), null);
  } },
  { name: 'Photo Album: layouts, captions, black & white, rotation, frames, text boxes', run: () => {
    const items = [1, 2, 3, 4, 5].map((i) => ({ kind: 'pic', name: `p${i}.jpg`, mime: 'image/jpeg', bytes: new Uint8Array([i]), w: 400, h: 300, rot: i === 2 ? 90 : 0, brightness: i === 3 ? 20 : 0, contrast: 0 }));
    items.splice(2, 0, { kind: 'text', text: 'Hello' });
    for (const layout of ALBUM_LAYOUTS) {
      const { doc, media } = buildAlbum(items, { layout, captions: true, bw: true, frame: 'simpleBlack' });
      const per = layout === 'fit' ? 1 : Number(layout[0]);
      assert.equal(doc.slides.length, 1 + Math.ceil(items.length / per), layout);
      assert.equal(media.size, 5);
      const pics = doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'image');
      assert.equal(pics.length, 5);
      for (const p of pics) { assert.equal(p.pic.recolor.kind, 'grayscale'); assert.ok(p.line.width > 0); assert.ok(p.x >= -0.5 && p.y >= -0.5 && p.x + p.w <= doc.size.w + 0.5, `${layout} inside`); }
      assert.equal(pics.find((p) => p.name === 'p2.jpg').rot, 90);
      assert.equal(pics.find((p) => p.name === 'p3.jpg').pic.brightness, 20);
      const caps = doc.slides.flatMap((s) => s.elements).filter((e) => e.name === 'Caption').length;
      assert.equal(caps, layout === 'fit' ? 0 : 5);
      if (layout.endsWith('t')) assert.ok(doc.slides[1].elements.some((e) => e.placeholder === 'title'));
    }
  } },
  { name: 'Edit Photo Album: metadata kept; rebuild replaces only the album slides, in place, with a new theme', run: () => {
    const items = [1, 2, 3].map((i) => ({ kind: 'pic', name: `p${i}.png`, mime: 'image/png', bytes: new Uint8Array([i]), w: 300, h: 200, rot: 0, brightness: 0, contrast: 0 }));
    const { doc } = buildAlbum(items, { layout: '2t', captions: true });
    const meta = doc.settings.photoAlbum;
    assert.equal(meta.layout, '2t'); assert.equal(meta.items.length, 3); assert.ok(meta.items.every((it) => it.media && !it.bytes));
    assert.equal(doc.slides.filter((s) => s.album).length, 2);
    const extra = { id: 'mine', layout: 'blank', elements: [], animations: [], comments: [] };
    doc.slides.push(extra);
    const reordered = [meta.items[2], meta.items[0], { kind: 'text', text: 'Hi' }, meta.items[1]];
    const other = DECK_THEMES.find((t) => t.id !== doc.theme.id).id;
    const made = rebuildAlbum(doc, reordered, { layout: '1', frame: 'simpleBlack', captions: false, bw: true, theme: other, title: meta.title }, applyDeckTheme);
    assert.equal(made.length, 4);
    assert.equal(doc.slides.length, 1 + 4 + 1);
    assert.equal(doc.slides.at(-1).id, 'mine', 'other slides stay where they were');
    assert.equal(doc.theme.id, other);
    assert.equal(doc.slides[1].elements.find((e) => e.type === 'image').name, 'p3.png');
    assert.ok(doc.slides[1].elements.find((e) => e.type === 'image').pic.recolor);
    assert.equal(doc.settings.photoAlbum.items[2].kind, 'text');
  } },
];
