// Operators for what is in the painter's hand: brushes (take, save, describe, throw away), their falloff, size and stencil, palettes, and the paint curves
// that strokes can follow. Paint curves keep their points in pixels of the view they are drawn in, from its bottom left corner.
import { BRUSH_SETTINGS, FALLOFF_SHAPES, activeBrush, activeBrushId, brushEdited, brushesOf, findBrush, freeId, modeOfDoc, paintOf, saveBrushAs, setActiveBrush, setBrushValue } from './brushes.js';
import { activeObject } from './doc.js';
import { viewFor } from './livework.js';
import { fromLight, luminance, rgbToHsv, toLight } from './paintcolor.js';
import { failWith } from './sculptops.js';
import { openFlatStroke, openStroke } from './strokerun.js';
import { findTexture } from './textures.js';

const fail = failWith({
  NO_BRUSH: ['There is no such brush', '그런 브러시가 없습니다'],
  BUILT_IN: ['This brush comes with the program: save it under a name of its own first', '프로그램에 들어 있는 브러시입니다: 먼저 다른 이름으로 저장하세요'],
  NO_PICTURE: ['There is no such picture', '그런 그림이 없습니다'],
  UVS: ['The mesh has no UVs to paint through: add simple UVs first', '칠할 UV가 없습니다: 먼저 간단한 UV를 추가하세요'],
  CANVAS: ['No image to paint on: add a texture to paint first', '칠할 이미지가 없습니다: 먼저 칠할 텍스처를 추가하세요'],
});

/** The mode whose brush is meant: that of the document, or in the Image Editor the one for pictures. */
export const paintMode = (ctx) => ctx.paintMode ?? modeOfDoc(ctx.doc);
const painting = (ctx) => Boolean(paintMode(ctx));

// ─────────────── palettes

/** The palette in use in a mode. */
export function paletteOf(doc, mode) { const id = paintOf(doc).palette?.[mode]; return doc.palettes?.find((p) => p.id === id) ?? doc.palettes?.[0] ?? null; }
export function setPalette(doc, mode, id) { (paintOf(doc).palette ??= {})[mode] = id; }
export function addPalette(doc, name = 'Palette') {
  doc.palettes ??= [];
  const taken = new Set(doc.palettes.map((p) => p.name));
  let title = name;
  for (let k = 1; taken.has(title); k++) title = `${name}.${String(k).padStart(3, '0')}`;
  const palette = { id: freeId(doc.palettes, 'palette'), name: title, colors: [], active: -1 };
  doc.palettes.push(palette);
  return palette;
}
/** Puts a colour into the palette in use, made when there is none. */
export function addSwatch(doc, mode, color, weight = 0) {
  const palette = paletteOf(doc, mode) ?? addPalette(doc);
  palette.colors.push({ color: [...color], weight });
  palette.active = palette.colors.length - 1;
  setPalette(doc, mode, palette.id);
  return palette;
}
const bySign = (...parts) => { for (const x of parts) if (Math.abs(x) > 1e-7) return x; return 0; };
/** Colours in the order of one of PALETTE_SORTS. */
export function sortSwatches(colors, type = 'HSV') {
  const with_ = colors.map((c, i) => { const shown = c.color.map(fromLight); return { c, i, hsv: rgbToHsv(shown), mean: (shown[0] + shown[1] + shown[2]) / 3, light: luminance(shown) }; });
  const [h, s, v] = [0, 1, 2].map((k) => (a, b) => a.hsv[k] - b.hsv[k]);
  const order = {
    HSV: (a, b) => bySign(h(a, b), s(a, b), v(b, a)), SVH: (a, b) => bySign(s(a, b), v(b, a), h(a, b)), VHS: (a, b) => bySign(v(b, a), h(a, b), s(a, b)),
    LUMINANCE: (a, b) => bySign(b.mean - a.mean, b.light - a.light),
  }[type];
  return with_.sort((a, b) => order(a, b) || a.i - b.i).map((x) => x.c);
}
export const PALETTE_SORTS = ['HSV', 'SVH', 'VHS', 'LUMINANCE'];
/** The colours a picture is made of, in steps of a tenth. */
export function pictureColors({ width, height, rgba }, threshold = 1) {
  const steps = 10 ** threshold;
  const seen = new Set();
  const out = [];
  for (let i = 0; i < width * height * 4; i += 4) {
    const c = [0, 1, 2].map((k) => Math.floor((rgba[i + k] / 255) * steps));
    const key = c[0] * 1e6 + c[1] * 1e3 + c[2];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ color: c.map((x) => toLight(Math.floor((x / steps) * 255) / 255)), weight: 0 });
  }
  return sortSwatches(out, 'HSV');
}

// ─────────────── paint curves

export const curveById = (doc, id) => doc.paintCurves?.find((c) => c.id === id) ?? null;
/** The paint curve of the brush in hand. */
export const paintCurveOf = (doc, mode) => (mode ? curveById(doc, activeBrush(doc, mode).values.paintCurve) : null);
export function newPaintCurve(doc, mode) {
  doc.paintCurves ??= [];
  const taken = new Set(doc.paintCurves.map((c) => c.name));
  let name = 'PaintCurve';
  for (let k = 1; taken.has(name); k++) name = `PaintCurve.${String(k).padStart(3, '0')}`;
  const curve = { id: freeId(doc.paintCurves, 'pcurve'), name, points: [], add: 0 };
  doc.paintCurves.push(curve);
  setBrushValue(doc, mode, 'paintCurve', curve.id);
  return curve;
}
/** A point's selection: 1 its left handle, 2 the point, 4 its right handle. */
export const CURVE_PARTS = { left: 1, co: 2, right: 4 };
const addAfter = (curve, i) => (i === 0 && curve.points.length > 1 ? 0 : i + 1);
export function addCurvePoint(curve, at) {
  for (const p of curve.points) p.sel = 0;
  const i = Math.max(0, Math.min(curve.points.length, curve.add ?? curve.points.length));
  curve.points.splice(i, 0, { co: [...at], left: [...at], right: [...at], pressure: 1, sel: 7 });
  curve.add = addAfter(curve, i);
  return i;
}
/** The part of a curve nearest to a place: { index, part }, within `reach` pixels. */
export function nearCurve(curve, [x, y], reach = 20) {
  let best = null;
  let d = reach;
  curve?.points.forEach((p, index) => {
    for (const part of ['co', 'left', 'right']) { const far = Math.abs(p[part][0] - x) + Math.abs(p[part][1] - y); if (far < d) { d = far; best = { index, part }; } }
  });
  return best;
}
/** Moves a point with its handles, or one handle; with `align` the other handle goes straight across from it. */
export function slideCurve(curve, { index, part }, delta, align = false) {
  const p = curve.points[index];
  const moved = (q) => [q[0] + delta[0], q[1] + delta[1]];
  if (part === 'co') { for (const key of ['co', 'left', 'right']) p[key] = moved(p[key]); return; }
  p[part] = moved(p[part]);
  if (align) { const other = part === 'left' ? 'right' : 'left'; p[other] = [2 * p.co[0] - p[part][0], 2 * p.co[1] - p[part][1]]; }
}
/** The points of a curve as strokes need them: y counts down from the top of a view of this height. */
export const curveInView = (curve, height) => curve.points.map((p) => ({ ...p, co: [p.co[0], height - p.co[1]], left: [p.left[0], height - p.left[1]], right: [p.right[0], height - p.right[1]] }));

// ─────────────── sizes

/** The brush made larger or smaller by a factor: in whole pixels, and at least by one. */
export function scaleBrush(doc, mode, scalar) {
  const { values } = activeBrush(doc, mode);
  let size = Math.round(values.size * scalar);
  if (size === values.size && scalar !== 1) size += scalar > 1 ? 1 : -1;
  setBrushValue(doc, mode, 'size', Math.max(1, Math.min(BRUSH_SETTINGS.size.max, size)));
  setBrushValue(doc, mode, 'radius', Math.max(BRUSH_SETTINGS.radius.min, values.radius * scalar));
}

const stencilKeys = (second) => (second ? { pos: 'maskStencilPosition', size: 'maskStencilSize', angle: 'maskAngle', scale: 'maskScale', texture: 'maskTexture', mapping: 'maskMapping' } : { pos: 'stencilPosition', size: 'stencilSize', angle: 'textureAngle', scale: 'textureScale', texture: 'texture', mapping: 'textureMapping' });
export { stencilKeys };

export function registerBrushOps(register, { num, int, bool, choice, hidden }) {
  const op = (id, en, ko, icon, props, exec, more = {}) => register({ id, en, ko, icon, category: 'sculpt', poll: painting, props, exec, ...more });
  const text = (name, en, ko, def = '') => ({ name, en, ko, type: 'string', def });
  const inHand = (ctx) => findBrush(ctx.doc, activeBrushId(ctx.doc, paintMode(ctx)));
  const own = (ctx) => painting(ctx) && !inHand(ctx)?.essential;

  op('brush.asset_activate', 'Activate Brush', '브러시 고르기', 'tool-brush', [hidden('asset_library_type', 'LOCAL', 'string'), hidden('asset_library_identifier', '', 'string'), { ...text('relative_asset_identifier', 'Brush', '브러시'), type: 'string' }, bool('use_toggle', 'Toggle', '다시 고르면 되돌리기', false)], (ctx, p) => {
    const mode = paintMode(ctx);
    const wanted = String(p.relative_asset_identifier).split(/[\\/]/).at(-1);
    const brush = brushesOf(ctx.doc, mode).find((x) => x.id === wanted) ?? brushesOf(ctx.doc, mode).find((x) => x.name === wanted);
    if (!brush) fail(ctx, 'NO_BRUSH');
    setActiveBrush(ctx.doc, mode, brush.id, p.use_toggle);
  }, { undo: false });
  op('brush.asset_save_as', 'Save as Brush', '새 브러시로 저장', 'save', [text('name', 'Name', '이름'), hidden('asset_library_reference', '', 'string'), text('catalog_path', 'Catalog', '분류')], (ctx, p) => {
    const mode = paintMode(ctx);
    const id = activeBrushId(ctx.doc, mode);
    const brush = saveBrushAs(ctx.doc, id, { name: p.name.trim(), catalog: p.catalog_path.trim() });
    // What was changed went into the new brush; the old one is as it was.
    delete paintOf(ctx.doc).edits[id];
    setActiveBrush(ctx.doc, mode, brush.id);
  });
  op('brush.asset_save', 'Save Brush', '브러시 저장', 'save', [], (ctx) => {
    const brush = inHand(ctx);
    if (brush.essential) fail(ctx, 'BUILT_IN');
    if (!brushEdited(ctx.doc, brush.id)) return 'CANCELLED';
    Object.assign(brush.values, structuredClone(paintOf(ctx.doc).edits[brush.id]));
    delete paintOf(ctx.doc).edits[brush.id];
    return undefined;
  }, { poll: own });
  op('brush.asset_revert', 'Revert Brush', '브러시 되돌리기', 'refresh', [], (ctx) => { const id = activeBrushId(ctx.doc, paintMode(ctx)); if (!brushEdited(ctx.doc, id)) return 'CANCELLED'; delete paintOf(ctx.doc).edits[id]; return undefined; }, { undo: false });
  op('brush.asset_delete', 'Delete Brush', '브러시 삭제', 'delete', [], (ctx) => {
    const brush = inHand(ctx);
    if (brush.essential) fail(ctx, 'BUILT_IN');
    const p = paintOf(ctx.doc);
    ctx.doc.brushes.splice(ctx.doc.brushes.indexOf(brush), 1);
    delete p.edits[brush.id];
    const back = p.previous[brush.mode];
    p.active[brush.mode] = findBrush(ctx.doc, back) ? back : findBrush(ctx.doc, brush.from) ? brush.from : undefined;
    if (!p.active[brush.mode]) delete p.active[brush.mode];
    paintOf(ctx.doc);
  }, { poll: own });
  op('brush.asset_edit_metadata', 'Edit Brush Details', '브러시 정보 편집', 'edit', [text('catalog_path', 'Catalog', '분류'), text('author', 'Author', '만든 이'), text('description', 'Description', '설명')], (ctx, p) => {
    const brush = inHand(ctx);
    if (brush.essential) fail(ctx, 'BUILT_IN');
    const next = { catalog: p.catalog_path, author: p.author, description: p.description };
    if (JSON.stringify(next) === JSON.stringify(brush.meta)) return 'CANCELLED';
    brush.meta = next;
    return undefined;
  }, { poll: own });
  op('brush.asset_load_preview', 'Load Preview Image', '미리보기 그림 넣기', 'image', [{ name: 'filepath', en: 'Image', ko: '이미지', type: 'image', def: '' }], (ctx, p) => {
    const brush = inHand(ctx);
    if (brush.essential) fail(ctx, 'BUILT_IN');
    const name = String(p.filepath).split(/[\\/]/).at(-1);
    const image = ctx.doc.images.find((i) => i.id === p.filepath || i.name === p.filepath || i.name === name);
    const entry = image && ctx.images?.[image.id];
    if (!image) fail(ctx, 'NO_PICTURE');
    brush.preview = entry?.rgba && ctx.encodeImage ? ctx.encodeImage(shrink(entry, 128)) : image.dataUrl;
  }, { poll: (ctx) => own(ctx) && ctx.doc.images.length > 0 });

  const shapes = Object.keys(FALLOFF_SHAPES);
  op('brush.curve_preset', 'Falloff Curve Preset', '감쇠 곡선 모양', 'curve', [choice('shape', 'Shape', '모양', 'SMOOTH', shapes)], (ctx, p) => { setBrushValue(ctx.doc, paintMode(ctx), 'curve', structuredClone(FALLOFF_SHAPES[p.shape])); }, { undo: false });
  op('brush.scale_size', 'Scale Brush Size', '브러시 크기 배율', 'radius', [num('scalar', 'Scalar', '배율', 1, 0, 2, 0.05)], (ctx, p) => { if (p.scalar === 1) return 'CANCELLED'; scaleBrush(ctx.doc, paintMode(ctx), p.scalar); return undefined; }, { undo: false });

  // Stencils
  const texmode = choice('texmode', 'Tool', '어느 텍스처', 'PRIMARY', ['PRIMARY', 'SECONDARY']);
  const stencilled = (ctx) => { if (!painting(ctx)) return false; const { values } = activeBrush(ctx.doc, paintMode(ctx)); return values.textureMapping === 'STENCIL' || values.maskMapping === 'STENCIL'; };
  op('brush.stencil_control', 'Move Stencil', '스텐실 옮기기', 'move4', [choice('mode', 'Tool', '동작', 'TRANSLATION', ['TRANSLATION', 'SCALE', 'ROTATION']), texmode, hidden('delta', [0, 0]), hidden('factor', [1, 1]), hidden('angle', 0, 'number')], (ctx, p) => {
    const mode = paintMode(ctx);
    const { values } = activeBrush(ctx.doc, mode);
    const key = stencilKeys(p.texmode === 'SECONDARY');
    if (p.mode === 'TRANSLATION') setBrushValue(ctx.doc, mode, key.pos, values[key.pos].map((x, k) => x + p.delta[k]));
    else if (p.mode === 'SCALE') setBrushValue(ctx.doc, mode, key.size, values[key.size].map((x, k) => Math.max(5, x * p.factor[k])));
    else setBrushValue(ctx.doc, mode, key.angle, values[key.angle] + (p.angle * 180) / Math.PI);
  }, { undo: false, poll: stencilled, stencil: true });
  op('brush.stencil_fit_image_aspect', 'Fit Stencil to Image', '스텐실을 그림 비율로', 'maximize', [bool('use_repeat', 'Use Repeat', '반복 횟수 반영', true), bool('use_scale', 'Use Scale', '크기 반영', true), bool('mask', 'Mask', '텍스처 마스크', false)], (ctx, p) => {
    const mode = paintMode(ctx);
    const { values } = activeBrush(ctx.doc, mode);
    const key = stencilKeys(p.mask);
    const block = findTexture(ctx.doc, values[key.texture]);
    const image = block?.type === 'IMAGE' ? ctx.doc.images.find((i) => i.id === block.image) : null;
    const size = image && [image.width ?? ctx.images?.[image.id]?.width, image.height ?? ctx.images?.[image.id]?.height];
    if (!size?.[0] || !size[1]) return 'CANCELLED';
    const aspect = [0, 1].map((k) => size[k] * (p.use_scale ? values[key.scale][k] : 1) * (p.use_repeat && (block.extension ?? 'REPEAT') === 'REPEAT' ? [block.repeatX ?? 1, block.repeatY ?? 1][k] : 1));
    const factor = Math.sqrt(Math.abs((values[key.size][0] * values[key.size][1]) / (aspect[0] * aspect[1])));
    setBrushValue(ctx.doc, mode, key.size, aspect.map((x) => x * factor));
    return undefined;
  }, { undo: false, poll: stencilled });
  op('brush.stencil_reset_transform', 'Reset Stencil', '스텐실 초기화', 'refresh', [bool('mask', 'Mask', '텍스처 마스크', false)], (ctx, p) => {
    const mode = paintMode(ctx);
    const key = stencilKeys(p.mask);
    const obj = activeObject(ctx.doc);
    const [width, height] = ctx.viewSize ?? (obj ? (({ width: w, height: h }) => [w, h])(viewFor(ctx, obj)) : [1920, 1080]);
    setBrushValue(ctx.doc, mode, key.pos, [width / 2, height / 2]);
    setBrushValue(ctx.doc, mode, key.size, [256, 256]);
    setBrushValue(ctx.doc, mode, key.angle, 0);
  }, { undo: false, poll: stencilled });

  // Palettes
  const current = (ctx) => (painting(ctx) ? paletteOf(ctx.doc, paintMode(ctx)) : null);
  const some = (ctx) => (current(ctx)?.colors.length ?? 0) > 0;
  op('palette.new', 'New Palette', '새 팔레트', 'new', [], (ctx) => { setPalette(ctx.doc, paintMode(ctx), addPalette(ctx.doc).id); });
  op('palette.color_add', 'Add Color to Palette', '팔레트에 색 추가', 'add', [], (ctx) => {
    const mode = paintMode(ctx);
    const { values } = activeBrush(ctx.doc, mode);
    addSwatch(ctx.doc, mode, mode === 'WEIGHT' ? [0, 0, 0] : values.color, mode === 'WEIGHT' ? values.weight : 0);
  });
  op('palette.color_delete', 'Delete Palette Color', '팔레트 색 삭제', 'delete', [], (ctx) => {
    const palette = current(ctx);
    if (!palette.colors[palette.active]) return 'CANCELLED';
    palette.colors.splice(palette.active, 1);
    palette.active = palette.colors.length ? Math.max(0, palette.active - 1) : -1;
    return undefined;
  }, { poll: some });
  op('palette.color_move', 'Move Palette Color', '팔레트 색 이동', 'sort', [choice('type', 'Type', '방향', 'UP', ['UP', 'DOWN'])], (ctx, p) => {
    const palette = current(ctx);
    const to = palette.active + (p.type === 'UP' ? -1 : 1);
    if (!palette.colors[palette.active] || !palette.colors[to]) return 'CANCELLED';
    palette.colors.splice(to, 0, palette.colors.splice(palette.active, 1)[0]);
    palette.active = to;
    return undefined;
  }, { poll: some });
  op('palette.sort', 'Sort Palette', '팔레트 정렬', 'sort', [choice('type', 'Type', '기준', 'HSV', PALETTE_SORTS)], (ctx, p) => {
    const palette = current(ctx);
    const held = palette.colors[palette.active];
    const next = sortSwatches(palette.colors, p.type);
    if (next.every((c, i) => c === palette.colors[i])) return 'CANCELLED';
    palette.colors = next;
    palette.active = next.indexOf(held);
    return undefined;
  }, { poll: (ctx) => (current(ctx)?.colors.length ?? 0) > 1 });
  op('palette.join', 'Join Palettes', '팔레트 합치기', 'join', [text('palette', 'Palette', '팔레트')], (ctx, p) => {
    const palette = current(ctx);
    const other = ctx.doc.palettes.find((x) => x.id === p.palette || x.name === p.palette);
    if (!other || other === palette || !other.colors.length) return 'CANCELLED';
    palette.colors.push(...structuredClone(other.colors));
    return undefined;
  }, { poll: (ctx) => Boolean(current(ctx)) && ctx.doc.palettes.length > 1 });
  op('palette.extract_from_image', 'Extract Palette from Image', '이미지에서 팔레트 뽑기', 'eyedropper', [int('threshold', 'Threshold', '나누는 정도', 1, 1, 1), hidden('image', '', 'string')], (ctx, p) => {
    const image = ctx.doc.images.find((i) => i.id === p.image || i.name === p.image) ?? (p.image ? null : ctx.doc.images.find((i) => i.id === ctx.shownImage) ?? ctx.doc.images.at(-1));
    const entry = image && ctx.images?.[image.id];
    if (!entry?.rgba) fail(ctx, 'NO_PICTURE');
    const palette = addPalette(ctx.doc, image.name);
    palette.colors = pictureColors(entry, p.threshold);
    palette.active = palette.colors.length ? 0 : -1;
    setPalette(ctx.doc, paintMode(ctx) ?? 'IMAGE', palette.id);
  }, { poll: (ctx) => ctx.doc.images.length > 0 });

  // Paint curves
  const curveHere = (ctx) => paintCurveOf(ctx.doc, paintMode(ctx));
  const drawn = (ctx) => (curveHere(ctx)?.points.length ?? 0) > 0;
  const location = hidden('location', [0, 0]);
  op('paintcurve.new', 'New Paint Curve', '새 페인트 커브', 'curve', [], (ctx) => { newPaintCurve(ctx.doc, paintMode(ctx)); });
  op('paintcurve.add_point', 'Add Paint Curve Point', '페인트 커브 점 추가', 'add', [location], (ctx, p) => { const mode = paintMode(ctx); addCurvePoint(paintCurveOf(ctx.doc, mode) ?? newPaintCurve(ctx.doc, mode), p.location); });
  op('paintcurve.add_point_slide', 'Add Curve Point and Slide', '점 추가하며 끌기', 'add', [location, hidden('slide', [0, 0])], (ctx, p) => {
    const mode = paintMode(ctx);
    const curve = paintCurveOf(ctx.doc, mode) ?? newPaintCurve(ctx.doc, mode);
    const index = addCurvePoint(curve, p.location);
    if (p.slide[0] || p.slide[1]) slideCurve(curve, { index, part: 'right' }, p.slide, true);
  }, { hidden: true });
  op('paintcurve.delete_point', 'Remove Paint Curve Point', '페인트 커브 점 제거', 'delete', [], (ctx) => {
    const curve = curveHere(ctx);
    const left = curve.points.filter((p) => !p.sel);
    if (left.length === curve.points.length) return 'CANCELLED';
    // New points go on from where the first one was taken out.
    const at = curve.points.findIndex((p) => p.sel);
    curve.points = left;
    curve.add = at >= left.length ? left.length : addAfter(curve, Math.max(0, at - 1));
    return undefined;
  }, { poll: drawn });
  op('paintcurve.select', 'Select Paint Curve Point', '페인트 커브 점 선택', 'select-all', [location, bool('toggle', 'Toggle', '모두 켜고 끄기', false), bool('extend', 'Extend', '더하기', false)], (ctx, p) => {
    const curve = curveHere(ctx);
    if (p.toggle) { const on = curve.points.some((x) => x.sel); for (const x of curve.points) x.sel = on ? 0 : 7; return undefined; }
    const hit = nearCurve(curve, p.location);
    if (!p.extend) for (const x of curve.points) x.sel = 0;
    if (!hit) return p.extend ? 'CANCELLED' : undefined;
    const point = curve.points[hit.index];
    const bit = hit.part === 'co' ? 7 : CURVE_PARTS[hit.part];
    point.sel = p.extend && (point.sel & bit) === bit ? point.sel & ~bit : point.sel | bit;
    curve.add = addAfter(curve, hit.index);
    return undefined;
  }, { poll: drawn, hidden: true });
  op('paintcurve.slide', 'Slide Paint Curve Point', '페인트 커브 점 끌기', 'move4', [bool('align', 'Align Handles', '핸들 맞춤', false), bool('select', 'Select', '고르면서', true), location, hidden('delta', [0, 0])], (ctx, p) => {
    const curve = curveHere(ctx);
    const hit = p.select ? nearCurve(curve, p.location) : (() => { const index = curve.points.findIndex((x) => x.sel); if (index < 0) return null; const { sel } = curve.points[index]; return { index, part: sel & 2 ? 'co' : sel & 1 ? 'left' : 'right' }; })();
    if (!hit) return 'CANCELLED';
    if (p.select) { for (const x of curve.points) x.sel = 0; curve.points[hit.index].sel = hit.part === 'co' ? 7 : CURVE_PARTS[hit.part]; }
    if (!p.delta[0] && !p.delta[1]) return p.select ? undefined : 'CANCELLED';
    slideCurve(curve, hit, p.delta, p.align);
    return undefined;
  }, { poll: drawn, hidden: true });
  op('paintcurve.draw', 'Draw Curve', '커브 따라 칠하기', 'tool-brush', [], (ctx) => {
    const mode = paintMode(ctx);
    const curve = paintCurveOf(ctx.doc, mode);
    if (curve.points.length < 2) return 'CANCELLED';
    const { picture } = ctx;
    const obj = activeObject(ctx.doc);
    const { strokeMethod } = activeBrush(ctx.doc, mode).values;
    const more = strokeMethod === 'CURVE' ? {} : { values: { strokeMethod: 'CURVE' } };
    let run;
    if (picture) run = openFlatStroke(ctx, picture.image, { ...picture.options?.(), curve: picture.points(curve), ...more });
    else { const view = viewFor(ctx, obj); run = openStroke(ctx, obj, mode, { view, curve: curveInView(curve, view.height), held: ctx.heldMesh?.(obj) ?? null, ...more }); }
    if (!run) fail(ctx, ctx.strokeProblem);
    const [first] = run.curve;
    run.begin({ x: first.co[0], y: first.co[1], pressure: first.pressure ?? 1 });
    if (!run.finish()) return 'CANCELLED';
    if (!picture) ctx.keepMesh?.(obj, run.held);
    return undefined;
  }, { poll: drawn });
  op('paintcurve.cursor', 'Place Cursor', '커서 놓기', 'tool-cursor', [location], (ctx, p) => { if (!ctx.placeCursor?.(p.location)) return 'CANCELLED'; return undefined; }, { hidden: true, poll: (ctx) => painting(ctx) && Boolean(ctx.placeCursor) });

  // The root-to-tip falloff of the comb for hair curves.
  op('brush.sculpt_curves_falloff_preset', 'Curve Falloff Preset', '커브 감쇠 모양', 'curve', [choice('shape', 'Shape', '모양', 'SMOOTH', shapes)], (ctx, p) => { setHairFalloff(ctx.doc, p.shape); }, { poll: (ctx) => ctx.doc.mode === 'SCULPT_CURVES' });
}

/** Root (0) to tip (1) for the comb, the shape turned so that a preset that fades ends at the root. */
export function setHairFalloff(doc, shape) {
  const s = doc.curvesSculpt ??= { tool: 'COMB', symmetry: [false, false, false], brushes: {} };
  (s.brushes.COMB ??= {}).falloff = structuredClone(FALLOFF_SHAPES[shape]);
}

/** A picture small enough for a button. */
function shrink({ width, height, rgba }, most) {
  const k = Math.max(1, Math.max(width, height) / most);
  const [w, h] = [Math.max(1, Math.round(width / k)), Math.max(1, Math.round(height / k))];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sum = [0, 0, 0, 0];
    let n = 0;
    const [x1, y1] = [Math.max(Math.floor(x * k) + 1, Math.floor((x + 1) * k)), Math.max(Math.floor(y * k) + 1, Math.floor((y + 1) * k))];
    for (let j = Math.floor(y * k); j < Math.min(height, y1); j++) for (let i = Math.floor(x * k); i < Math.min(width, x1); i++) { for (let c = 0; c < 4; c++) sum[c] += rgba[(j * width + i) * 4 + c]; n++; }
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = sum[c] / Math.max(1, n);
  }
  return { width: w, height: h, rgba: out };
}
