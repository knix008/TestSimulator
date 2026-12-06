// Image workbench: picture headers and sizes, real-size math (aspect lock, scale by two points), the planes a
// picture is put on, and the picture plane object built in a document.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import {
  imageSize, svgSize, mimeOfName, dataUrlOf, bytesOfDataUrl, initialSize, lockedSize, planePlacement, imageFrame, imageCorners, pixelAt, scaleByPoints, MM_PER_PIXEL,
} from '../../src/wb/image-lib.js';
import { fitZoom, zoomAbout } from '../../src/ui/image-view.js';
import { plateDrawingSvg } from '../../src/samples/image-plot.js';

before(async () => { await loadKernel(); });

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
const nearVec = (a, b, tol = 1e-6) => a.forEach((v, i) => near(v, b[i], tol));

/** A PNG header of w × h pixels (signature + IHDR is all the size reader needs). */
function pngHeader(w, h) {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
}
function bmpHeader(w, h) {
  const b = new Uint8Array(54); b[0] = 0x42; b[1] = 0x4d;
  const v = new DataView(b.buffer); v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, -h, true);
  return b;
}
function jpegHeader(w, h) {
  // SOI, an APP0 segment, then SOF0 with the size.
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0]);
}

test('picture sizes are read from PNG, JPEG, BMP and SVG headers', () => {
  assert.deepEqual(imageSize(pngHeader(640, 480)), { width: 640, height: 480, format: 'png' });
  assert.deepEqual(imageSize(jpegHeader(300, 200)), { width: 300, height: 200, format: 'jpeg' });
  assert.deepEqual(imageSize(bmpHeader(64, 32)), { width: 64, height: 32, format: 'bmp' });
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"></svg>');
  const s = imageSize(svg);
  assert.equal(s.format, 'svg'); assert.equal(s.width, 120); assert.equal(s.height, 80);
  assert.deepEqual(svgSize('<svg width="10mm" height="5mm"></svg>').width > 0, true);
  assert.equal(imageSize(new TextEncoder().encode(plateDrawingSvg())).width, 480);
  assert.equal(mimeOfName('Plan.JPG'), 'image/jpeg');
  assert.equal(mimeOfName('notes.txt'), null);
});

test('a data URL round-trips the picture bytes', () => {
  const bytes = pngHeader(3, 4);
  const url = dataUrlOf(bytes, 'image/png');
  assert.match(url, /^data:image\/png;base64,/);
  const back = bytesOfDataUrl(url);
  assert.equal(back.mime, 'image/png');
  assert.deepEqual([...back.bytes], [...bytes]);
});

test('a picture comes in at 96 pixels to the inch, or at the width asked, in proportion', () => {
  const a = initialSize(960, 480);
  near(a.width, 960 * MM_PER_PIXEL); near(a.height, 480 * MM_PER_PIXEL);
  near(MM_PER_PIXEL * 96, 25.4);
  const b = initialSize(400, 300, 200);
  assert.deepEqual(b, { width: 200, height: 150 });
});

test('the aspect lock follows whichever side changed', () => {
  const aspect = 0.5;
  assert.deepEqual(lockedSize({ width: 300, height: 100, lock: true, aspect, lastWidth: 200, lastHeight: 100 }), { width: 300, height: 150 });
  assert.deepEqual(lockedSize({ width: 200, height: 40, lock: true, aspect, lastWidth: 200, lastHeight: 100 }), { width: 80, height: 40 });
  assert.deepEqual(lockedSize({ width: 300, height: 40, lock: false, aspect, lastWidth: 200, lastHeight: 100 }), { width: 300, height: 40 });
});

test('pictures face the viewer on the XY, XZ and YZ planes', () => {
  const xy = imageFrame(planePlacement('XY', 5));
  nearVec(xy.origin, [0, 0, 5]); nearVec(xy.xDir, [1, 0, 0]); nearVec(xy.yDir, [0, 1, 0]);
  const xz = imageFrame(planePlacement('XZ', 0));
  nearVec(xz.xDir, [1, 0, 0]); nearVec(xz.yDir, [0, 0, 1]);
  const yz = imageFrame(planePlacement('YZ', 0));
  nearVec(yz.xDir, [0, 1, 0]); nearVec(yz.yDir, [0, 0, 1]);
  const c = imageCorners(planePlacement('XY'), 100, 50);
  nearVec(c[0], [-50, -25, 0]); nearVec(c[2], [50, 25, 0]);
  const px = pixelAt([-50, 25, 0], { placement: planePlacement('XY'), width: 100, height: 50, pixelWidth: 200, pixelHeight: 100 });
  nearVec(px, [0, 0]);
});

test('scaling by two points makes their distance the one typed and keeps the first point in place', () => {
  const placement = planePlacement('XY');
  const p1 = [-10, 0, 0]; const p2 = [30, 30, 0]; // 50 apart
  const r = scaleByPoints(p1, p2, 100, { placement, width: 120, height: 80 });
  near(r.factor, 2); near(r.width, 240); near(r.height, 160);
  nearVec(r.placement.base, [10, 0, 0]);
  // The first point is at the same place on the picture before and after.
  const before = pixelAt(p1, { placement, width: 120, height: 80, pixelWidth: 1200, pixelHeight: 800 });
  const after = pixelAt(p1, { placement: r.placement, width: r.width, height: r.height, pixelWidth: 1200, pixelHeight: 800 });
  nearVec(before, after);
  assert.throws(() => scaleByPoints(p1, p1, 10, { placement, width: 1, height: 1 }));
  assert.throws(() => scaleByPoints(p1, p2, 0, { placement, width: 1, height: 1 }));
});

test('the picture tab fits and zooms about the pointer', () => {
  near(fitZoom(1000, 500, 520, 520, 10), 0.51);
  const v = zoomAbout({ zoom: 1, x: 0, y: 0 }, 2, 100, 50);
  near(v.zoom, 2); near(v.x, -100); near(v.y, -50);
});

test('an image plane is a face of the real size with the picture as its texture', async () => {
  const doc = new CadDocument({ name: 'Img' }); doc.kernel = rep; doc.language = 'en';
  const bytes = pngHeader(200, 100);
  const o = doc.addObject('image.plane', { props: { ImageData: dataUrlOf(bytes, 'image/png'), PixelWidth: 200, PixelHeight: 100, Width: 80, Height: 80, Placement: planePlacement('XZ', 3) } });
  await doc.recompute();
  const r = doc.results.get(o.name);
  assert.equal(r.error ?? null, null);
  near(o.props.Width, 80); near(o.props.Height, 40, 1e-6);
  assert.ok(r.shape, 'a face');
  assert.match(r.texture.url, /^data:image\/png/);
  nearVec(r.texture.origin, [0, -3, 0]);
  near(r.texture.opacity, 1);
  // Changing only the height moves the width with it.
  doc.setProp(o.name, 'Height', 20);
  await doc.recompute();
  near(doc.get(o.name).props.Width, 40); near(doc.get(o.name).props.Height, 20);
  // Without a picture the plane warns.
  const empty = doc.addObject('image.plane', {});
  await doc.recompute();
  assert.ok(doc.results.get(empty.name).warnings?.length);
});

test('the Image workbench commands are there', () => {
  for (const id of ['image.import', 'image.replace', 'image.scale', 'image.open', 'image.trace', 'image.lockAspect']) assert.ok(COMMANDS.get(id), id);
});
