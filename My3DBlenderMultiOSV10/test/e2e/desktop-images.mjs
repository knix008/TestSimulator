// Desktop steps about pictures and their files: what the program writes is read back from the disk by this script. Every file is made here, in the
// suite's scratch folder; no file dialog is opened (files are given to the operators, a folder comes from `app.chooseFolder`).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { readExr } from '../../src/core/exr.js';
import { waitFor } from './cdp.mjs';

const A = 'window.__my3d';
const lit = JSON.stringify;
const crc = (b) => zlib.crc32(b);
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
/** A PNG of one colour, or of what `at(x, y)` gives. */
function png(width, height, at) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(typeof at === 'function' ? at(x, y) : at, y * (width * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
/** The pixels of a PNG of 8 bits with three or four values each: { width, height, at(x, y) }. */
function unpng(bytes) {
  let idat = []; let width; let height; let n;
  for (let i = 8; i < bytes.length;) { const size = bytes.readUInt32BE(i); const type = bytes.toString('latin1', i + 4, i + 8); const data = bytes.subarray(i + 8, i + 8 + size); if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); if (data[8] !== 8 || data[12]) throw new Error('not a plain PNG'); n = { 2: 3, 6: 4 }[data[9]]; } if (type === 'IDAT') idat.push(data); i += size + 12; }
  idat = zlib.inflateSync(Buffer.concat(idat)); const stride = width * n; const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < stride; x++) {
    const a = x >= n ? out[y * stride + x - n] : 0; const b = y ? out[(y - 1) * stride + x] : 0; const c = x >= n && y ? out[(y - 1) * stride + x - n] : 0;
    const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    out[y * stride + x] = idat[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][idat[y * (stride + 1)]];
  }
  return { width, height, at: (x, y) => [...out.subarray((y * width + x) * n, (y * width + x) * n + n)] };
}

export async function imageSteps({ step, js, scratch, assert, eq }) {
  const home = path.join(scratch, 'pictures');
  fs.mkdirSync(home, { recursive: true });
  const at = (...name) => path.join(home, ...name);
  const op = (id, props = {}) => js(`${A}.op(${lit(id)}, ${lit(props)})`);
  const query = (id) => `${A}.query('[data-testid="${id}"]')`;
  const read = (name) => unpng(fs.readFileSync(at(name)));
  /** Opens files by their paths, as the file dialog hands them over. */
  const open = async (names, props = {}) => {
    const before = await js(`${A}.doc.images.length`);
    await js(`(async () => { const files = []; for (const path of ${lit(names.map((n) => at(n)))}) { const text = await window.__TAURI_INTERNALS__.invoke('read_base64_file', { path }); files.push({ name: path.split(/[\\\\/]/).pop(), path, bytes: Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) }); } ${A}.op('image.open', { files, ...${lit(props)} }); })()`);
    await waitFor(() => js(`${A}.doc.images.length === ${before + 1}`), 10000);
    return js(`${A}.doc.images.at(-1).id`);
  };
  const image = (id, what) => js(`(() => { const image = ${A}.doc.images.find((i) => i.id === ${lit(id)}); const entry = ${A}.images[image.id]; return ${what}; })()`);
  const pixel = (id, i = 0) => image(id, `Array.from((entry.data ?? entry.rgba).subarray(${i * 4}, ${i * 4 + 4}))`);
  const error = async () => { await waitFor(() => js(`Boolean(${query('error-text')})`), 8000); const text = await js(`${query('error-text')}.textContent`); await js(`${A}.closeAllDialogs()`); await waitFor(() => js(`!${query('error-text')}`), 8000); return text; };
  const answer = async (id) => { await waitFor(() => js(`Boolean(${query(`ask-${id}`)})`), 8000); await js(`${query(`ask-${id}`)}.click()`); await waitFor(() => js(`!${query(`ask-${id}`)}`), 8000); };
  const saved = (name, was) => waitFor(() => !fs.readFileSync(at(name)).equals(was), 8000);

  await step('a picture opened from a file, changed, goes back into that file; relative to the project', async () => {
    await js(`${A}.fileSaved()`); await op('wm.new'); await waitFor(() => js(`${A}.projectPath === null && ${A}.doc.images.length === 0`), 8000);
    await op('wm.save_as_mainfile', { filepath: at('scene.my3d') });
    await waitFor(() => js(`Boolean(${A}.projectPath)`), 8000);
    await js("document.querySelector('[data-testid=ws-uv]').click()");
    const was = png(8, 4, (x, y) => [x * 30, y * 60, 10, 255]); fs.writeFileSync(at('tile.png'), was);
    const id = await open(['tile.png']);
    eq(await image(id, '[image.path, image.width, image.height]'), ['//tile.png', 8, 4], 'where it is');
    await op('image.invert', { image: id, invert_r: true, invert_g: true, invert_b: true });
    assert(fs.readFileSync(at('tile.png')).equals(was), 'nothing is written before it is saved');
    await op('image.save', { image: id }); await saved('tile.png', was);
    eq(await js(`Boolean(${query('ask-write')})`), false, 'the file was chosen by the user: no question');
    const now = read('tile.png'); eq([now.width, now.height, now.at(0, 0), now.at(7, 3)], [8, 4, [255, 255, 245, 255], [45, 75, 245, 255]], 'on the disk');
  });

  await step('a file that changed outside is read again; a missing one is reported and the picture stays', async () => {
    const id = await js(`${A}.doc.images[0].id`);
    fs.writeFileSync(at('tile.png'), png(5, 5, [1, 2, 3, 255]));
    await op('image.reload', { image: id });
    await waitFor(() => image(id, 'image.width === 5'), 8000);
    eq(await pixel(id), [1, 2, 3, 255], 'read again');
    fs.rmSync(at('tile.png'));
    await op('image.reload', { image: id });
    assert((await error()).length > 5, 'it says so');
    eq([await image(id, '[image.width, image.path]'), await pixel(id)], [[5, '//tile.png'], [1, 2, 3, 255]], 'as it was');
  });

  await step('a packed picture is unpacked into textures beside the project, the folder made, and tiles with their numbers', async () => {
    for (const [n, c] of [[1001, [200, 0, 0, 255]], [1002, [0, 150, 0, 255]]]) fs.writeFileSync(at(`wall.${n}.png`), png(4, 4, c));
    const id = await open(['wall.1001.png', 'wall.1002.png']);
    eq(await image(id, 'image.tiles.map((x) => x.number)'), [1001, 1002], 'tiles');
    await op('image.pack', { image: id }); await waitFor(() => image(id, 'Boolean(image.pack)'), 8000);
    eq(fs.existsSync(at('textures')), false, 'no folder yet');
    await op('image.unpack', { image: id, method: 'WRITE_LOCAL', ask: false });
    await waitFor(() => image(id, '!image.pack'), 8000);
    eq([read('textures/wall.1001.png').at(1, 1), read('textures/wall.1002.png').at(1, 1)], [[200, 0, 0, 255], [0, 150, 0, 255]], 'on the disk');
    eq(await image(id, 'image.path'), '//textures/wall.1001.png', 'it is read from there now');
    // What is there is used rather than written over.
    await op('image.pack', { image: id }); await waitFor(() => image(id, 'Boolean(image.pack)'), 8000);
    fs.writeFileSync(at('textures', 'wall.1001.png'), png(4, 4, [9, 8, 7, 255]));
    await op('image.unpack', { image: id, method: 'USE_LOCAL', ask: false });
    await waitFor(() => image(id, '!image.pack'), 8000);
    eq([await pixel(id), read('textures/wall.1001.png').at(0, 0)], [[9, 8, 7, 255], [9, 8, 7, 255]], 'the file that was there');
  });

  await step('a new picture of light is saved as EXR and HDR files and read back with its numbers', async () => {
    await op('image.new', { name: 'Light', width: 6, height: 6, color: [1, 0.5, 0.25, 1], float: true });
    const id = await js(`${A}.doc.images.at(-1).id`);
    for (const [format, depth, name] of [['OPEN_EXR', '32', 'light.exr'], ['HDR', '32', 'light.hdr']]) {
      await op('image.save_as', { image: id, filepath: at(name), format, color_mode: 'RGBA', color_depth: depth, copy: true, ask: false });
      await answer('write'); // a path nobody chose in a dialog is asked about
      await waitFor(() => fs.existsSync(at(name)) && fs.statSync(at(name)).size > 50, 8000);
    }
    const want = await pixel(id);
    const back = await open(['light.exr']);
    eq(await pixel(back), want, 'EXR'); assert(readExr(new Uint8Array(fs.readFileSync(at('light.exr')))), 'an EXR file');
    const hdr = await pixel(await open(['light.hdr'])); assert(hdr.every((x, i) => Math.abs(x - want[i]) < 0.01), `HDR ${hdr}`);
  });

  await step('painted frames of a sequence are written into their files, the others left alone', async () => {
    for (let n = 1; n <= 3; n++) fs.writeFileSync(at(`walk_000${n}.png`), png(64, 64, [0, 0, 40 * n, 255]));
    const files = [1, 2, 3].map((n) => `walk_000${n}.png`);
    const id = await open(files);
    const was = files.map((n) => fs.readFileSync(at(n)));
    eq(await image(id, '[image.source, image.user.frames]'), ['SEQUENCE', 3], 'a sequence');
    await js("document.querySelector('[data-testid=ws-layout]').click()");
    await js(`(() => { const a = ${A}; const cube = a.doc.objects.find((o) => o.type === 'MESH'); a.doc.selected = [cube.id]; a.doc.activeId = cube.id; a.setFrame(2); a.changed('frame', true); })()`);
    await op('object.mode_set', { mode: 'TEXTURE_PAINT' });
    eq(await js(`${A}.doc.mode`), 'TEXTURE_PAINT', 'painting');
    await js(`(() => { const p = ${A}.doc.paint ?? (${A}.doc.paint = {}); p.modes = { ...p.modes, IMAGE: { ...p.modes?.IMAGE, paintMode: 'IMAGE', canvas: ${lit(id)} } }; ${A}.changed('canvas', true); })()`);
    const [x, y] = await js(`(() => { const c = document.querySelector('[data-testid=gl-canvas]').getBoundingClientRect(); return [c.width / 2, c.height / 2, c.x, c.y]; })()`).then(([w, h, left, top]) => js(`(() => { document.querySelector('[data-testid=gl-canvas]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, clientX: ${left + w}, clientY: ${top + h} })); return [${w}, ${h}]; })()`)); // the view the pointer is in is the one painted in
    await waitFor(() => js(`Boolean(${A}.ctx.paintView)`), 8000);
    await waitFor(() => js(`${A}.images[${lit(id)}]?.frame === 1`), 8000); // the second frame is read
    await op('paint.image_paint', { stroke: [{ mouse: [x, y], pressure: 1 }, { mouse: [x + 12, y + 6], pressure: 1 }] });
    eq(await image(id, 'Object.keys(image.edits ?? {})'), ['1'], 'the frame shown was painted');
    eq(files.map((n, i) => fs.readFileSync(at(n)).equals(was[i])), [true, true, true], 'the files are not touched yet');
    await op('image.save_sequence', { image: id }); await saved(files[1], was[1]);
    eq(files.map((n, i) => fs.readFileSync(at(n)).equals(was[i])), [true, false, true], 'only its file');
    const now = read(files[1]); let changed = 0; for (let k = 0; k < 4096; k++) if (lit(now.at(k % 64, k >> 6).slice(0, 3)) !== '[0,0,80]') changed++;
    assert(now.width === 64 && changed > 3 && changed < 4096, `${changed} pixels painted`);
    await waitFor(() => image(id, '!image.edits'), 8000);
    // Light goes back into EXR frames with its numbers.
    const glows = [1, 2, 3].map((n) => `glow_000${n}.exr`);
    await op('image.new', { name: 'Glow', width: 64, height: 64, color: [0.5, 0.5, 0.5, 1], float: true });
    const glow = await js(`${A}.doc.images.at(-1).id`);
    for (const name of glows) { await op('image.save_as', { image: glow, filepath: at(name), format: 'OPEN_EXR', color_mode: 'RGBA', color_depth: '32', copy: true, ask: false }); await answer('write'); await waitFor(() => fs.existsSync(at(name)) && fs.statSync(at(name)).size > 50, 8000); }
    const run = await open(glows);
    const old = glows.map((n) => fs.readFileSync(at(n)));
    await js(`(() => { const p = ${A}.doc.paint; p.modes.IMAGE.canvas = ${lit(run)}; p.unified = { ...p.unified, useColor: true, color: [6, 3, 1] }; ${A}.changed('canvas', true); })()`);
    await waitFor(() => js(`Boolean(${A}.images[${lit(run)}]?.data) && ${A}.images[${lit(run)}].frame === 1`), 8000);
    await op('paint.image_paint', { stroke: [{ mouse: [x, y], pressure: 1 }, { mouse: [x + 12, y + 6], pressure: 1 }] });
    await op('image.save_sequence', { image: run }); await saved(glows[1], old[1]);
    eq(glows.map((n, i) => fs.readFileSync(at(n)).equals(old[i])), [true, false, true], 'only the EXR file of the frame');
    const { channels } = readExr(new Uint8Array(fs.readFileSync(at(glows[1])))).parts[0];
    const most = Math.max(...channels.map((c) => c.data.reduce((m, v) => Math.max(m, v), 0)));
    assert(most > 5 && most <= 6.01, `the brightest number in the file is ${most}`);
    await op('object.mode_set', { mode: 'OBJECT' });
  });

  await step('a file nobody chose is not written over without a yes, and a folder that cannot be made is reported', async () => {
    const was = png(3, 3, [5, 5, 5, 255]); fs.writeFileSync(at('other.png'), was);
    await op('image.new', { name: 'Mine', width: 4, height: 4, color: [1, 0, 0, 1] });
    const id = await js(`${A}.doc.images.at(-1).id`);
    const save = (file) => op('image.save_as', { image: id, filepath: file, format: 'PNG', color_mode: 'RGBA', color_depth: '8', copy: true, ask: false });
    // A way round through `..` ends at the same file, and is asked about just so.
    for (const file of [at('other.png'), path.join(home, 'textures') + path.sep + '..' + path.sep + 'other.png']) {
      await save(file); await answer('cancel');
      assert(fs.readFileSync(at('other.png')).equals(was), 'not written');
    }
    await save(at('other.png')); await answer('write'); await saved('other.png', was);
    eq(read('other.png').at(0, 0), [255, 0, 0, 255], 'written after a yes');
    // Where a file stands there can be no folder.
    await save(path.join(home, 'other.png', 'deep.png')); await answer('write');
    assert((await error()).length > 5, 'it says so');
    eq(read('other.png').at(0, 0), [255, 0, 0, 255], 'the file in the way is as it was');
  });

  await step('a path from the project’s folder has to wait until the project is saved', async () => {
    await js(`${A}.fileSaved()`); await op('wm.new'); await waitFor(() => js(`${A}.projectPath === null && ${A}.doc.images.length === 0`), 8000);
    await op('image.new', { name: 'Loose', width: 4, height: 4 });
    const id = await js(`${A}.doc.images[0].id`);
    await op('image.pack', { image: id }); await waitFor(() => image(id, 'Boolean(image.pack)'), 8000);
    await op('image.unpack', { image: id, method: 'WRITE_LOCAL', ask: false });
    assert(/Save the project first/.test(await error()), 'it says so');
    eq(await image(id, 'Boolean(image.pack)'), true, 'still packed');
    await js(`${A}.fileSaved()`); await op('wm.new'); await waitFor(() => js(`${A}.doc.images.length === 0`), 8000);
  });
}
