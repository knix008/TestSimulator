// The operators for pictures of the document that need no window. Which picture: the one named by `image`, else the one the Image Editor shows
// (ctx.imageSpace.state.source), else the last. Pixels are in ctx.images[id] = { width, height, rgba, data?, layers?, tiles? } (lightpixels.js).
// image.tiles = [{ number, label, width, height, dataUrl }]: the first is the picture itself and has no dataUrl of its own; image.activeTile is a number.
import { urlName } from './latepictures.js';
import { newId } from './doc.js';
import { GENERATED, flipPicture, generatedPicture, invertPicture, resizePicture, rotatePicture } from './imageedit.js';
import { bool, choice, freeName, given, int, num, text } from './opprops.js';
import { activeTile, firstTile, keptPixels, putPixels, tilePixels } from './lightpixels.js';
import { clipLength, clipOf, isRunning, userFrame } from './runningimages.js';

const MOST = 8192;
const byName = (doc, id) => doc.images.find((i) => i.id === id || i.name === id);
export const imageOf = (ctx, p = {}) => (p.image ? byName(ctx.doc, p.image) ?? null : byName(ctx.doc, ctx.imageSpace?.state?.source) ?? (ctx.imageSpace?.state?.source === 'RENDER' || ctx.imageSpace?.state?.source === 'VIEWER' ? null : ctx.doc.images.at(-1) ?? null));
const pixels = (ctx, image) => (image ? ctx.images?.[image.id] : null);
const loaded = (ctx) => Boolean(pixels(ctx, imageOf(ctx))?.rgba);

// ─────────────── whether a picture was changed since it was saved

/** Differs for any two contents: the end of a file holds its sums. */
export const markOf = (image) => [image, ...(image.tiles ?? []).slice(1)].map((t) => `${urlName(t)?.length ?? 0}:${urlName(t)?.slice(-72) ?? ''}${t.file ? `:${t.file.data.length}:${t.file.data.slice(-72)}` : ''}`).join('|');
export const isChanged = (image) => image.saved !== undefined && image.saved !== markOf(image);
export const keepMark = (image) => { image.saved = markOf(image); };

// ─────────────── pixels

export { activeTile, putPixels, tilePixels };

/** Runs `change(picture)` over the tile in hand, or all of them, and over paint layers alike. */
function rework(ctx, image, change, everyTile = false) {
  const entry = pixels(ctx, image);
  if (!entry?.rgba) return false;
  const first = firstTile(image);
  for (const number of everyTile && image.tiles ? image.tiles.map((t) => t.number) : [activeTile(image)]) {
    const now = pixels(ctx, image);
    const from = tilePixels(now, image, number);
    if (!from?.rgba) continue;
    const size = { width: from.width, height: from.height };
    const layers = number === first && image.layers && now.layers ? Object.fromEntries(image.layers.filter((l) => now.layers[l.id]).map((l) => [l.id, change({ ...size, rgba: now.layers[l.id].rgba })])) : null;
    putPixels(ctx, image, change({ ...size, rgba: from.rgba, data: from.data }), { number, layers });
  }
  return true;
}

/** A new picture of the document. */
export function addImage(ctx, name, buffer, more = {}) {
  const [kept, pixels] = keptPixels(ctx, buffer, { url: more.dataUrl });
  const image = { id: newId('img'), name: freeName(ctx.doc.images.map((i) => i.name), name || 'Untitled'), width: buffer.width, height: buffer.height, ...more, ...kept };
  ctx.doc.images.push(image);
  if (ctx.images) ctx.images[image.id] = { ...pixels, name: image.name, version: 0, ...(image.tiles ? { tiles: { [image.tiles[0].number]: pixels } } : {}) };
  keepMark(image);
  return image;
}

// ─────────────── sequences and movies

export { clipLength, clipOf, isRunning, userFrame };

// ─────────────── operators

const GENERATE = [num('alpha_value', 'Alpha Value', '알파 값', 1, 0, 1, 0.05), choice('generated_type', 'Generated Type', '만들 그림', 'BLANK', GENERATED), int('width', 'Width', '폭', 1024, 1, MOST), int('height', 'Height', '높이', 1024, 1, MOST), bool('alpha', 'Alpha', '알파', true), bool('float', '32-bit Float', '32비트 부동소수점')];
const COLOUR = { name: 'color', en: 'Color', ko: '색', type: 'color', def: [0, 0, 0] };
/** red, green, blue and alpha of a colour setting, which scripts may give as four numbers. */
const colourOf = (p) => [...p.color.slice(0, 3), p.alpha ? p.color[3] ?? p.alpha_value ?? 1 : 1];

export function registerImageOps(register) {
  const op = (id, en, ko, icon, props, exec, { poll = () => true, ...more } = {}) => register({
    id: `image.${id}`, en, ko, icon, category: 'image', props: [...props, given('image')], ...more,
    poll: (ctx) => poll(ctx) && (ctx.doc.images.length > 0),
    exec: (ctx, p) => { const image = imageOf(ctx, p); return image && exec(ctx, image, p) !== false ? undefined : 'CANCELLED'; },
  });

  register({
    id: 'image.new', en: 'New Image', ko: '새 이미지', icon: 'new',
    props: [text('name', 'Name', '이름', 'Untitled'), int('width', 'Width', '폭', 1024, 1, MOST), int('height', 'Height', '높이', 1024, 1, MOST), COLOUR, num('alpha', 'Alpha', '알파', 1, 0, 1, 0.05), choice('generated_type', 'Generated Type', '만들 그림', 'BLANK', GENERATED), bool('float', '32-bit Float', '32비트 부동소수점'), bool('tiled', 'Tiled', '타일로 나누기')],
    exec: (ctx, p) => {
      const color = [...p.color.slice(0, 3), p.color[3] ?? Number(p.alpha)];
      const image = addImage(ctx, p.name, generatedPicture(p.generated_type, p.width, p.height, color, p.float), { generated: { type: p.generated_type, color, ...(p.float ? { float: true } : {}) }, ...(p.tiled ? { tiles: [{ number: 1001, label: '', width: p.width, height: p.height }], activeTile: 1001 } : {}) });
      ctx.newImage = image.id;
    },
  });

  op('remove', 'Delete Image', '이미지 지우기', 'delete', [], (ctx, image) => { ctx.doc.images = ctx.doc.images.filter((i) => i !== image); delete ctx.images?.[image.id]; return true; }, { poll: (ctx) => Boolean(imageOf(ctx)) });
  op('flip', 'Flip Image', '이미지 뒤집기', 'flip-x', [bool('use_flip_x', 'Horizontal', '가로'), bool('use_flip_y', 'Vertical', '세로')], (ctx, image, p) => (p.use_flip_x || p.use_flip_y) && rework(ctx, image, (x) => flipPicture(x, p.use_flip_x, p.use_flip_y)), { poll: loaded });
  op('rotate_orthogonal', 'Rotate Image', '이미지 돌리기', 'turn-right', [choice('degrees', 'Degrees', '각도', '90', ['90', '180', '270'])], (ctx, image, p) => rework(ctx, image, (x) => rotatePicture(x, p.degrees)), { poll: loaded });
  op('invert', 'Invert Channels', '채널 반전', 'invert', [bool('invert_r', 'Red', '빨강'), bool('invert_g', 'Green', '초록'), bool('invert_b', 'Blue', '파랑'), bool('invert_a', 'Alpha', '알파')], (ctx, image, p) => {
    const on = [p.invert_r, p.invert_g, p.invert_b, p.invert_a];
    return on.some(Boolean) && rework(ctx, image, (x) => invertPicture(x, on));
  }, { poll: loaded });
  op('resize', 'Resize Image', '이미지 크기 바꾸기', 'resize', [{ name: 'size', en: 'Size', ko: '크기', type: 'vec2', def: [0, 0], min: 0, max: MOST, step: 1 }, bool('all_udims', 'All UDIM Tiles', '모든 UDIM 타일')], (ctx, image, p) => {
    const now = tilePixels(pixels(ctx, image), image, activeTile(image));
    const [w, h] = [0, 1].map((k) => Math.min(MOST, Math.round(p.size[k])) || (k ? now.height : now.width));
    if (!(w > 0 && h > 0) || (!p.all_udims && w === now.width && h === now.height)) return false;
    return rework(ctx, image, (x) => resizePicture(x, w, h), p.all_udims);
  }, { poll: loaded });

  // ── tiles
  const tiled = (ctx) => Boolean(imageOf(ctx)?.tiles);
  op('use_tiles', 'Use UDIM Tiles', 'UDIM 타일 쓰기', 'tiles', [bool('on', 'On', '켜기', true)], (ctx, image, p) => {
    if (p.on === Boolean(image.tiles) || isRunning(image)) return false;
    const entry = pixels(ctx, image);
    if (p.on) {
      image.tiles = [{ number: 1001, label: '', width: image.width ?? entry?.width, height: image.height ?? entry?.height }];
      image.activeTile = 1001;
      if (entry) entry.tiles = { 1001: { src: entry.src, width: entry.width, height: entry.height, rgba: entry.rgba, ...(entry.data ? { data: entry.data, straight: entry.straight, from: entry.from } : {}) } };
    } else { delete image.tiles; delete image.activeTile; if (entry) delete entry.tiles; }
    return true;
  }, { poll: loaded });
  const fresh = (p) => ({ ...generatedPicture(p.generated_type, p.width, p.height, colourOf(p), p.float) });
  op('tile_add', 'Add Tile', '타일 추가', 'add', [int('number', 'Number', '번호', 1002, 1001, 2000), int('count', 'Count', '개수', 1, 1, 1000), text('label', 'Label', '라벨'), bool('fill', 'Fill', '채우기', true), COLOUR, ...GENERATE], (ctx, image, p) => {
    let last = null;
    for (let number = p.number; number < Math.min(2001, p.number + p.count); number++) {
      if (image.tiles.some((t) => t.number === number)) continue;
      image.tiles.push({ number, label: p.count === 1 ? p.label : '' });
      last = number;
      putPixels(ctx, image, p.fill ? fresh(p) : generatedPicture('BLANK', image.width, image.height, [0, 0, 0, 0]), { number });
    }
    if (last === null) return false;
    const first = image.tiles[0];
    image.tiles = [first, ...image.tiles.slice(1).sort((a, b) => a.number - b.number)];
    image.activeTile = last;
    return true;
  }, { poll: tiled });
  op('tile_remove', 'Remove Tile', '타일 제거', 'delete', [], (ctx, image) => {
    if (image.tiles.length < 2) return false;
    const number = activeTile(image);
    const at = image.tiles.findIndex((t) => t.number === number);
    const entry = pixels(ctx, image);
    // The next tile becomes the picture itself when the first goes.
    if (!at) {
      const next = image.tiles[1];
      const held = entry?.tiles?.[next.number];
      for (const key of ['file', 'layers', 'activeLayer', 'show']) delete image[key];
      Object.assign(image, { dataUrl: next.dataUrl, width: next.width, height: next.height, ...(next.file ? { file: next.file } : {}) });
      delete next.dataUrl;
      delete next.file;
      if (held) { const { data, straight, from, layers, ...rest } = entry; const tiles = { ...entry.tiles }; delete tiles[number]; ctx.images[image.id] = { ...rest, ...held, part: '', tiles, version: (entry.version ?? 0) + 1 }; }
    } else if (entry?.tiles) { delete entry.tiles[number]; entry.version = (entry.version ?? 0) + 1; }
    image.tiles.splice(at, 1);
    image.activeTile = image.tiles[Math.min(at, image.tiles.length - 1)].number;
    return true;
  }, { poll: (ctx) => tiled(ctx) && imageOf(ctx).tiles.length > 1 });
  op('tile_fill', 'Fill Tile', '타일 채우기', 'color', [COLOUR, ...GENERATE], (ctx, image, p) => {
    const number = activeTile(image);
    if (number === firstTile(image)) { delete image.layers; const entry = pixels(ctx, image); if (entry) delete entry.layers; }
    putPixels(ctx, image, fresh(p), { number });
    return true;
  }, { poll: tiled });

  // ── the length of a movie
  op('match_movie_length', 'Match Movie Length', '영상 길이에 맞추기', 'clock', [], (ctx, image) => {
    const length = clipLength(clipOf(ctx.doc, image));
    if (!length || image.user?.frames === length) return false;
    (image.user ??= {}).frames = length;
    return true;
  }, { poll: (ctx) => isRunning(imageOf(ctx)) });

  // ── the region that is rendered
  const region = (id, en, ko, icon, key, props, poll, exec) => register({ id: `image.${id}`, en, ko, icon, key, props, poll, exec: (ctx, p) => (exec(ctx, p) === false ? 'CANCELLED' : undefined) });
  const FULL = { x0: 0, y0: 0, x1: 1, y1: 1 };
  region('render_border', 'Render Region', '렌더 영역', 'render-region', 'Ctrl+B', [given('xmin', 0), given('xmax', 0), given('ymin', 0), given('ymax', 0), given('wait_for_input', true), given('border', null, 'vec')], () => true, (ctx, p) => {
    const size = ctx.imageSpace?.picture?.() ?? ctx.doc.render;
    const box = p.border ?? (p.xmax > p.xmin && p.ymax > p.ymin ? [p.xmin / size.width, p.ymin / size.height, p.xmax / size.width, p.ymax / size.height] : null);
    if (!box) { if (!ctx.imageSpace?.tool?.('border')) return false; return true; }
    const [x0, y0, x1, y1] = box.map((v) => Math.max(0, Math.min(1, v)));
    if (!(x1 > x0 && y1 > y0)) return false;
    Object.assign(ctx.doc.render, { border: { x0, y0, x1, y1 }, useBorder: true });
    return true;
  });
  region('clear_render_border', 'Clear Render Region', '렌더 영역 지우기', 'close', 'Ctrl+Alt+B', [], (ctx) => Boolean(ctx.doc.render.useBorder || ctx.doc.render.border), (ctx) => { const r = ctx.doc.render; Object.assign(r, { useBorder: false, border: { ...FULL } }); return true; });
}
