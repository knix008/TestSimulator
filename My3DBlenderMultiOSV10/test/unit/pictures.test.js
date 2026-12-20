// Pictures the window cannot show by itself: OpenEXR, Radiance, TIFF and TGA files read into numbers, kept in the document, and tiled pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeLayers, encodePicture } from '../../src/core/comp/files.js';
import { channelNames, cryptomattes, layerPicture, mainLayer, readExr } from '../../src/core/exr.js';
import { fileBytes, holdsFile, keepPicture, lightOf, pictureKind, readPicture, withLight } from '../../src/core/picturefile.js';
import { samplePicture, tileAt } from '../../src/core/nodes-shade.js';
import { generatedPicture } from '../../src/core/imageedit.js';
import { FILES } from './pictures.data.js';

const [W, H] = [19, 11];
const bytes = (name) => Uint8Array.from(Buffer.from(FILES[name][0], 'base64'));
const half = (x) => { const e = (x >> 10) & 31; const m = x & 1023; return (x & 0x8000 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24); };
const told = (name) => { const b = Buffer.from(FILES[name][1], 'base64'); const wide = b.length === W * H * 16; return Float64Array.from({ length: W * H * 4 }, (_, i) => (wide ? b.readFloatLE(i * 4) : half(b.readUInt16LE(i * 2)))); };
const worst = (a, b) => a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0);

test('OpenEXR files of every packing give the values another program reads', () => {
  for (const name of ['none', 'rle', 'zip', 'piz', 'pxr24', 'b44a']) {
    const p = layerPicture(mainLayer(readExr(bytes(name)))); assert.deepEqual([p.width, p.height], [W, H]);
    assert.equal(worst(p.data, told(name)), 0, name);
  }
  const p = layerPicture(mainLayer(readExr(bytes('dwaa')))); assert.ok(worst(p.data, told('dwaa')) < 0.008, 'a lossy file may end one step of a half number off');
});
test('OpenEXR files keep every layer, pass and view apart, and name their mattes', async () => {
  const image = (k) => ({ width: 5, height: 3, data: Float32Array.from({ length: 60 }, (_, i) => i * k) });
  const file = readExr(await encodeLayers([{ name: 'Main.Combined', image: image(1) }, { name: 'Main.Normal', image: image(2) }, { name: 'Depth', image: { ...image(3), grey: true } }], { format: 'OPEN_EXR_MULTILAYER', color_depth: '32' }));
  assert.deepEqual(file.layers.map((l) => [l.layer, l.pass, Object.keys(l.channels).sort().join('')]).sort(), [['', 'Depth', 'V'], ['Main', 'Combined', 'ABGR'], ['Main', 'Normal', 'ABGR']]);
  assert.equal(mainLayer(file).pass, 'Combined'); assert.deepEqual(layerPicture(mainLayer(file, { pass: 'Normal' })).data, image(2).data);
  assert.deepEqual(channelNames('A.b.Mist.left.Z', ['left', 'right']), { layer: 'A.b', pass: 'Mist', view: 'left', channel: 'Z' });
  const names = readExr(bytes('piz'), { only: () => false }); assert.deepEqual(names.parts[0].channels.map((c) => c.name).sort(), ['A', 'B', 'G', 'R']); assert.equal(names.parts[0].channels[0].data, null);
  const mattes = cryptomattes({ parts: [{ attributes: { 'cryptomatte/abc/name': 'Main.Crypto', 'cryptomatte/abc/manifest': '{"Box":"803b1009"}' } }] }); assert.deepEqual(mattes[0], { id: 'abc', name: 'Main.Crypto', hash: '', conversion: '', manifest: { Box: '803b1009' } });
  assert.throws(() => readExr(new Uint8Array(40)), /not an OpenEXR/);
});
test('TIFF files of 8, 16 and 32 bits give the values another program reads', () => {
  for (const [name, top] of [['tiff lzw 16', 65535], ['tiff zip float', 1]]) { const p = readPicture(bytes(name)); assert.equal(p.kind, 'TIFF'); assert.ok(worst(p.data, told(name).map((x) => x / top)) < 1e-7, name); }
  const p = readPicture(bytes('tiff packbits 8')); assert.equal(worst(p.rgba, told('tiff packbits 8')), 0);
});
test('Radiance and TGA files come back as they were written', async () => {
  const data = Float32Array.from({ length: 9 * 4 * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 37) % 50) / 10)); const image = { width: 9, height: 4, data };
  const light = readPicture(await encodePicture(image, { format: 'HDR' })); assert.equal(light.kind, 'HDR'); assert.equal(light.space, 'Linear Rec.709'); assert.ok(worst(light.data, data) < 0.04);
  const shown = { width: 9, height: 4, data: data.map((x, i) => (i % 4 === 3 ? 1 : x / 5)) };
  const t = readPicture(await encodePicture(shown, { format: 'TARGA', save_as_render: false })); assert.equal(t.kind, 'TGA'); assert.deepEqual([t.width, t.height, t.rgba.length], [9, 4, 144]);
  const same = readPicture(await encodePicture(shown, { format: 'TIFF', save_as_render: false })); assert.deepEqual(t.rgba, same.rgba);
  // Lines of runs, a palette, and one picture stored from the top.
  const packed = Uint8Array.from([0, 1, 9, 0, 0, 2, 0, 24, 0, 0, 0, 0, 3, 0, 2, 0, 8, 32, 0, 0, 255, 255, 0, 0, 0x83, 0, 1, 1, 0]); assert.equal(pictureKind(packed).kind, 'TGA');
  assert.deepEqual([...readPicture(packed).rgba].filter((_, i) => i % 4 !== 3).slice(0, 18), [255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 255, 255, 0, 0]);
});
test('a picture with more than bytes stays in the document beside its preview until it is painted on', () => {
  const image = { id: 'i', name: 'Light', ...keepPicture(bytes('piz')) };
  assert.equal(image.file.kind, 'EXR'); assert.match(image.dataUrl, /^data:image\/png/); assert.ok(holdsFile(JSON.parse(JSON.stringify(image)))); assert.deepEqual(fileBytes(image), bytes('piz'));
  const entry = withLight(image, { width: W, height: H, rgba: new Uint8ClampedArray(W * H * 4), src: image.dataUrl });
  assert.equal(entry.straight, true); const raw = told('piz'); const o = (5 * W + 4) * 4; assert.ok(Math.abs(entry.data[o] - raw[o] / raw[o + 3]) < 1e-6);
  image.dataUrl += ' '; assert.equal(holdsFile(image), false); withLight(image, entry); assert.equal(entry.data, undefined);
  assert.equal(keepPicture(bytes('tiff packbits 8')).file, undefined); assert.ok(lightOf(readPicture(bytes('tiff lzw 16')))); assert.throws(() => keepPicture(Uint8Array.from([0x38, 0x42, 0x50, 0x53, 0, 1])), /PSD/);
});
test('a picture of numbered tiles shows the tile a place falls in, and magenta where there is none', () => {
  const one = (r, g, b) => ({ width: 1, height: 1, rgba: new Uint8ClampedArray([r, g, b, 255]) });
  const img = { ...one(255, 0, 0), tiles: { 1001: one(255, 0, 0), 1002: one(0, 255, 0), 1012: one(0, 0, 255) } };
  const at = (u, v) => { const [tile, a, b] = tileAt(img, u, v); return tile ? samplePicture(tile, a, b, {}).slice(0, 3).map(Math.round).join() : null; };
  assert.deepEqual([at(0.5, 0.5), at(1.5, 0.5), at(1.2, 1.9), at(0.5, 1.5), at(-0.5, 0.5), at(-1.5, 0.5), at(10.5, 0.5)], ['1,0,0', '0,1,0', '0,0,1', null, '1,0,0', null, null]);
});
test('generated test pictures have the squares, crosses and colours of their kind', () => {
  const g = generatedPicture('UV_GRID', 64, 64); const at = (p, x, y) => [...p.rgba.slice(((63 - y) * 64 + x) * 4, ((63 - y) * 64 + x) * 4 + 3)];
  assert.deepEqual([at(g, 2, 2), at(g, 34, 2), at(g, 16, 16), at(g, 48, 16)].flat().map((x) => Math.round(x)), [150, 150, 150, 64, 64, 64, 229, 22, 22, 229, 177, 22]);
  assert.deepEqual([...generatedPicture('BLANK', 2, 1, [1, 0, 0, 0.5]).rgba], [255, 0, 0, 128, 255, 0, 0, 128]);
});
