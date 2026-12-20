// A stroke from its first dab to what it leaves in the document, the same for the pointer in the interface and for strokes given by scripts. The
// mode says what is worked on: the shape (SCULPT), the colours (VERTEX), the weights (WEIGHT) or the pictures (IMAGE) of a mesh.
import { activeBrush, brushValues, findBrush, modeValues } from './brushes.js';
import { Stroke } from './brushengine.js';
import { getMaterial, worldMatrix } from './doc.js';
import { FlatStroke, TextureStroke, lightInk, pictureReader } from './imagestroke.js';
import { collidersFor, plainLevel, putBack, takeUp, viewFor } from './livework.js';
import { flattenLayers, encodePNGDataUrl } from './paint.js';
import { fromLight } from './paintcolor.js';
import { storeLate } from './latepictures.js';
import { plainAgain, storePixels, tilePixels } from './lightpixels.js';
import { isRunning } from './runningimages.js';
import { paintable } from './paintlayers.js';
import { rigOf } from './paintops.js';
import { ColorStroke, WeightStroke } from './paintstroke.js';
import { dyntopoDetail } from './sculptmesh.js';
import { gravityIn } from './sculptops.js';
import { StrokePath } from './strokepath.js';
import { textureSampler } from './textures.js';

// ─────────────── pictures that are painted on

/** The pictures of a material that can be painted on, by the nodes that show them: [{ node, image, name }]; first the one that gives the base colour. */
export function paintSlots(doc, mat) {
  const nodes = mat?.nodes?.nodes;
  if (!nodes) return [];
  const out = [];
  for (const node of nodes) {
    const image = node.type === 'TEX_IMAGE' ? doc.images.find((i) => i.id === node.values?.image) : null;
    if (image && !out.some((s) => s.image === image)) out.push({ node, image, name: image.name });
  }
  const base = mat.nodes.links.find((l) => l.in === 'Base Color' && nodes.find((n) => n.id === l.to)?.type === 'BSDF_PRINCIPLED')?.from;
  return out.sort((a, b) => (b.node.id === base) - (a.node.id === base));
}
/** The one in hand: what was chosen, or the first. */
export function activePaintSlot(doc, mat) { const slots = paintSlots(doc, mat); return slots.find((s) => s.image.id === mat.paintImage) ?? slots[0] ?? null; }

/** The picture painted on at a material slot of an object, as the settings of the mode have it: an image of the document, or null. */
export function canvasImage(doc, obj, slot = 0) {
  const mode = modeValues(doc, 'IMAGE');
  if (mode.paintMode === 'IMAGE') return doc.images.find((i) => i.id === mode.canvas) ?? null;
  return activePaintSlot(doc, getMaterial(doc, obj.materials[slot] ?? obj.materials.find(Boolean)))?.image ?? null;
}

/** The pixels to paint of an image, or of one of its tiles: its own or its active layer's. `done(box)` after they changed, `store()` at the end. */
export function canvasOf(ctx, image, number = null) {
  const entry = image && ctx.images?.[image.id];
  const own = entry && tilePixels(entry, image, number);
  if (!own?.rgba) return null;
  if (own.data && !(own === entry && image.layers)) return lightCanvas(ctx, image, entry, own, number);
  const encode = (buffer) => ctx.encodeImage?.(buffer) ?? encodePNGDataUrl(buffer);
  const boxes = [];
  const touched = (box) => boxes.push(box ?? { x0: 0, y0: 0, x1: own.width - 1, y1: own.height - 1 });
  const here = () => ctx.doc.images.find((i) => i.id === image.id) ?? image;
  if (own !== entry && !isRunning(image)) return {
    width: own.width, height: own.height, rgba: own.rgba, image, entry,
    done(box) { touched(box); entry.version = (entry.version ?? 0) + 1; },
    store() {
      const tile = here().tiles.find((t) => t.number === number);
      delete tile.file;
      Object.assign(tile, { width: own.width, height: own.height });
      storeLate(tile, own, encode, boxes.splice(0));
      entry.version = (entry.version ?? 0) + 1;
    },
  };
  if (isRunning(image)) return { width: own.width, height: own.height, rgba: own.rgba, image, entry, done() { entry.version = (entry.version ?? 0) + 1; }, store() { storePixels(ctx, image, number, own, undefined, entry); } };
  const layer = image.layers?.[image.activeLayer ?? 0];
  const held = layer ? entry.layers?.[layer.id] : null;
  return {
    width: entry.width, height: entry.height, rgba: held?.rgba ?? entry.rgba, image, entry,
    done(box) {
      touched(box);
      if (held) flattenLayers(image.layers.map((l) => ({ ...l, rgba: entry.layers[l.id]?.rgba })), entry, box);
      entry.version = (entry.version ?? 0) + 1;
    },
    store() {
      const changed = boxes.splice(0);
      if (held) { Object.assign(held, { width: entry.width, height: entry.height }); storeLate(here().layers.find((l) => l.id === layer.id), held, encode, changed); }
      plainAgain(here(), entry);
      storeLate(here(), entry, encode, changed);
    },
  };
}

/** The same for pixels in floating point: strokes work on their light, and `rgba` shows what came of it. */
function lightCanvas(ctx, image, entry, from, number) {
  // The frames of a sequence are held for others too.
  if (isRunning(image)) from.data = from.data.slice();
  const ink = lightInk(from);
  const { width, height } = ink;
  let rows = null;
  return {
    ...ink, image, entry,
    done(box = null) {
      const { x0, y0, x1, y1 } = box ?? { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
      for (let y = y0; y <= y1; y++) for (let x = x0, o = (y * width + x) * 4; x <= x1; x++, o += 4) for (let c = 0; c < 4; c++) { const v = ink.rgba[o + c] / 255; from.data[o + c] = v; from.rgba[o + c] = c < 3 ? 255 * fromLight(v) : ink.rgba[o + c]; }
      rows = rows ? [Math.min(rows[0], y0), Math.max(rows[1], y1)] : [y0, y1];
      entry.version = (entry.version ?? 0) + 1;
    },
    store() { storePixels(ctx, image, number, { width, height, rgba: from.rgba, data: from.data.slice() }, rows ? { was: from.data, rows } : {}, entry); },
  };
}

// ─────────────── brushes as they are while Shift is held

const SMOOTHER = { SCULPT: 'smooth', VERTEX: 'vertex_blur', WEIGHT: 'weight_blur', IMAGE: 'image_blur' };
/** Brushes that smooth what they themselves change instead of taking up the smoothing brush. */
const OWN_WAY = new Set(['MASK', 'PAINT', 'SMEAR', 'DRAW_FACE_SETS']);

/** The settings a stroke goes by: { values, alt }. `smooth`: Shift is held. */
export function strokeValues(doc, mode, smooth = false) {
  const { values } = activeBrush(doc, mode);
  if (!smooth) return { values, alt: false };
  if (mode === 'SCULPT' && OWN_WAY.has(values.type)) return { values, alt: true };
  const id = SMOOTHER[mode];
  if (!findBrush(doc, id)) return { values, alt: false };
  // The size stays what it was, however the sizes are kept.
  return { values: { ...brushValues(doc, id), size: values.size, radius: values.radius, lockSize: values.lockSize }, alt: false };
}

/** Brushes keep their colours as light; a picture holds them as a screen shows them. */
const onPicture = (values) => {
  const shown = (c) => c.map((x, k) => (k < 3 ? fromLight(x) : x));
  return { ...values, color: shown(values.color), secondaryColor: shown(values.secondaryColor), gradient: values.gradient.map(([at, c]) => [at, shown(c)]) };
};

const texturesFor = (ctx, values) => {
  const { doc, images } = ctx;
  const out = {};
  const main = values.texture ? textureSampler(doc, images, values.texture) : null;
  const mask = values.maskTexture ? textureSampler(doc, images, values.maskTexture) : null;
  if (main) out.main = main;
  if (mask) out.mask = mask;
  return out;
};

const flatten = (rows) => { const out = new Float64Array(rows.length * 3); rows.forEach((r, i) => out.set(r, i * 3)); return out; };

/** Where the mesh was, and what layer lies on it, when the persistent base was set; it goes with the held mesh from stroke to stroke. */
function persistentOf(obj, live) {
  const kept = obj.data.persistent;
  if (!kept || kept.pos.length !== live.vertCount || live.remade) return null;
  return { pos: flatten(kept.pos), normals: flatten(kept.normals), layer: Float64Array.from(kept.layer ?? kept.pos.map(() => 0)) };
}

// ─────────────── the run of a stroke

/**
 * Opens a stroke on an object. `invert`: Ctrl; `smooth`: Shift; `held`: a mesh taken up before; `view`: brushview.js; `stencil(x, y)` → { color, k }: a
 * picture over the screen; `curve`: the points of a paint curve. Gives the run, or null with ctx.strokeProblem set when there is nothing to paint on.
 */
export function openStroke(ctx, obj, mode, { view = viewFor(ctx, obj), invert = false, smooth = false, held = null, seed = null, stencil = null, curve = null, values: given = null } = {}) {
  const { doc } = ctx;
  const { values: own, alt } = strokeValues(doc, mode, smooth);
  const meant = given ? { ...own, ...given } : own;
  const values = mode === 'IMAGE' ? onPicture(meant) : meant;
  const modes = modeValues(doc, mode);
  const work = takeUp(obj, held, doc);
  const { live } = work;
  const common = { values, mode: modes, view, invert, alt, seed: seed ?? (doc.paint.strokes = (doc.paint.strokes ?? 0) + 1), textures: mode === 'WEIGHT' ? {} : texturesFor(ctx, values) };
  const canvases = new Map();
  let persistent = null;
  let stroke;
  if (mode === 'SCULPT') {
    persistent = values.type === 'LAYER' && values.persistent ? persistentOf(obj, live) : null;
    live.persistent = persistent;
    const refine = modes.dyntopo && !work.multires ? (radius, at) => dyntopoDetail(modes, radius, view.pixel(at)) : null;
    const limit = work.multires && ['DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR'].includes(values.type) ? { limit: plainLevel(obj, work) } : null;
    const bumps = values.clothCollision && (values.type === 'CLOTH' || values.deformTarget === 'CLOTH_SIM') ? collidersFor(doc, obj) : [];
    stroke = new Stroke(live, { ...common, dyntopo: refine, dyntopoMethod: modes.detailMethod, multires: limit, pivot: obj.sculptPivot ?? null, gravity: modes.gravity > 0 ? gravityIn(doc, obj) : null, colliders: bumps });
  } else if (mode === 'VERTEX') stroke = new ColorStroke(live, { ...common, only: paintable(doc, live.mesh, mode) });
  else if (mode === 'WEIGHT') {
    const bones = rigOf(doc, obj)?.data.bones ?? null;
    const picked = modes.multiPaint && bones ? new Set(bones.filter((b) => b.sel && b.deform !== false).map((b) => b.name)) : null;
    stroke = new WeightStroke(live, { ...common, only: paintable(doc, live.mesh, mode), bones: bones?.filter((b) => b.deform !== false).map((b) => b.name) ?? null, several: picked ? live.mesh.vgroups.filter((g) => picked.has(g.name)) : null });
  } else {
    const canvas = (slot) => {
      const image = canvasImage(doc, obj, slot);
      if (!image) return null;
      if (!canvases.has(image.id)) canvases.set(image.id, canvasOf(ctx, image));
      return canvases.get(image.id);
    };
    if (!obj.data.uvs?.some(Boolean)) { ctx.strokeProblem = 'UVS'; return null; }
    if (![...new Set(live.mat ?? [0])].some(canvas)) { ctx.strokeProblem = 'CANVAS'; return null; }
    const reader = (id) => { const entry = ctx.images?.[id]; return entry?.rgba ? pictureReader(entry) : null; };
    const at = worldMatrix(doc, obj).clone().invert();
    const [x, y, z] = doc.cursor ?? [0, 0, 0];
    const e = at.elements;
    stroke = new TextureStroke(live, {
      ...common, canvas, stencil, faces: paintable(doc, live.mesh, mode)?.faces ?? null, stencilMask: modes.stencilMaskOn ? reader(modes.stencilMask) : null,
      clone: { point: [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]], image: reader(modes.cloneImage) },
    });
  }
  const run = new StrokeRun(stroke, { values, view, curve });
  Object.assign(run, { live, held: work, mode, canvases, obj });
  run.shown = () => { for (const [image, box] of stroke.boxes?.() ?? []) image.done(box); };
  run.store = () => {
    if (mode === 'IMAGE') { for (const c of canvases.values()) if (c && run.painted) c.store(); return; }
    if (persistent && !live.remade) { const round = (x) => Math.round(x * 1e6) / 1e6; obj.data.persistent = { ...obj.data.persistent, layer: Array.from(persistent.layer, round) }; }
    if (mode === 'SCULPT') putBack(obj, work); else live.saved = live.savedState();
  };
  return run;
}

/** A stroke in the Image Editor, in pixels of the picture from its top left corner. `canvas`: what is painted instead of the picture itself, such as a tile of it. */
export function openFlatStroke(ctx, image, { invert = false, smooth = false, seed = null, inside = null, stencil = null, curve = null, clone = null, values: given = null, canvas = canvasOf(ctx, image) } = {}) {
  const { doc } = ctx;
  const { values: own } = strokeValues(doc, 'IMAGE', smooth);
  const modes = modeValues(doc, 'IMAGE');
  if (!canvas) { ctx.strokeProblem = 'CANVAS'; return null; }
  // The brush is as many pixels of the picture wide as it is on the screen.
  const values = onPicture({ ...own, ...given, lockSize: 'VIEW' });
  const entry = ctx.images?.[modes.cloneImage];
  const mask = modes.stencilMaskOn ? ctx.images?.[modes.stencilMask] : null;
  const stroke = new FlatStroke(canvas, { values, mode: modes, invert, seed: seed ?? (doc.paint.strokes = (doc.paint.strokes ?? 0) + 1), textures: texturesFor(ctx, values), inside, stencil, stencilMask: mask?.rgba ? pictureReader(mask) : null, clone: { point: clone, image: entry?.rgba ? pictureReader(entry) : null } });
  const run = new StrokeRun(stroke, { values, view: stroke.view, curve });
  Object.assign(run, { mode: 'IMAGE', canvases: new Map([[image.id, canvas]]) });
  run.shown = () => { for (const [, box] of stroke.boxes()) canvas.done(box); };
  run.store = () => { if (run.painted) canvas.store(); };
  return run;
}

export class StrokeRun {
  constructor(stroke, { values, view, curve }) {
    Object.assign(this, { stroke, values, view, curve, painted: 0, dabs: 0 });
  }

  /** The brush's radius in pixels where the stroke begins. */
  pixelsAt(x, y) {
    const { values, view, stroke } = this;
    if (values.lockSize === 'VIEW') return values.size;
    const hit = stroke.hit(x, y);
    return hit ? values.radius / Math.max(1e-12, view.pixel(hit.point)) : values.size;
  }

  /** The pointer comes down. `sample`: { x, y, pressure, tilt, time }. Returns whether it met the surface. */
  begin(sample) {
    const { values, stroke } = this;
    const hit = stroke.hit(sample.x, sample.y);
    const onSurface = values.adaptiveSpacing || values.sceneSpacing === 'SCENE';
    const place = onSurface ? (x, y) => { const h = stroke.hit(x, y); if (!h) return null; const { toward } = this.view; return { point: h.point, facing: h.normal[0] * toward[0] + h.normal[1] * toward[1] + h.normal[2] * toward[2] }; } : null;
    const size = this.pixelsAt(sample.x, sample.y);
    this.path = new StrokePath({ ...values, size }, { place, radius: values.lockSize === 'VIEW' ? (hit ? values.size * this.view.pixel(hit.point) : 0) : values.radius, seed: stroke.mode?.seed ?? 1 });
    this.lay(this.path.begin(sample));
    return Boolean(hit) && !hit.miss;
  }

  move(sample) { return this.lay(this.path?.move(sample) ?? []); }
  tick(time) { return this.lay(this.path?.tick(time) ?? []); }

  /** Dabs as the path gives them. */
  lay(dabs) {
    for (const d of dabs) this.dab({ ...d, size: d.size ?? null });
    if (dabs.length) this.shown();
    return dabs.length;
  }

  dab(d) {
    const done = this.stroke.dab(d);
    if (done === null) return;
    this.dabs++;
    this.painted += done;
  }

  /** Ends it and stores the result. Returns whether anything changed. */
  finish() {
    if (this.path) this.lay(this.path.finish(this.curve));
    if (!this.dabs) return false;
    this.stroke.finish();
    this.shown();
    this.store();
    return true;
  }

  /** Leaves everything as it was. */
  cancel() { const whole = !this.dabs || this.stroke.cancel(); this.shown(); this.dabs = 0; this.painted = 0; return whole; }
}

/** The samples of a stroke as scripts give them, made into dabs: one for each, where its mouse was or at its place on the object. */
export function runSamples(run, samples, { override = false } = {}) {
  const { stroke, view, values } = run;
  for (const s of samples) {
    const [mx, my] = s.mouse ?? [0, 0];
    let [x, y] = [mx, view.height - my];
    let at = null;
    const given = s.location && (!s.mouse || (!override && s.location.some(Boolean)));
    if (given) {
      [x, y] = view.project(s.location);
      const hit = stroke.hit(x, y);
      if (hit) at = { ...hit, point: [...s.location] };
    }
    run.dab({ x, y, at, pressure: s.pressure ?? 1, tilt: s.x_tilt || s.y_tilt ? [s.x_tilt ?? 0, s.y_tilt ?? 0] : null, size: values.lockSize === 'VIEW' && s.size > 0 ? s.size : null });
  }
  return run.dabs;
}
export const objectHeld = (ctx, obj) => ctx.heldMesh?.(obj) ?? null;
