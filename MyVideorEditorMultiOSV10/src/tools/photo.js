// The photo editor: adjustments, filters, restoring, erasing objects, portrait retouching, new
// backgrounds, crop and resize, text and stickers, frames, and collages. Pixel work makes a new
// picture (the old one stays in the history); everything else is drawn over it (render/photo.js).
import { engine } from '../convert/engine.js';
import { convertSteps } from '../convert/args.js';
import { formatOf, IMAGE_FORMATS } from '../convert/formats.js';
import { layoutsFor, MOST } from '../domain/collage.js';
import { bulge, maskBox, push } from '../domain/photo-ops.js';
import { groupBackgrounds } from '../domain/presets-backgrounds.js';
import { graphicGroups, SHAPE_CATEGORIES, STICKER_CATEGORIES } from '../domain/presets-graphics.js';
import { EFFECT_CATEGORIES, LOOK_CATEGORIES } from '../domain/presets-looks.js';
import { TEXT_CATEGORIES } from '../domain/presets-text.js';
import { backgroundById, BACKGROUNDS, EFFECTS, EXTRA_EFFECTS, FILTERS, SHADER_EFFECTS, SHAPES, STICKERS, TEXT_STYLES, textStyleById } from '../domain/presets.js';
import { enlarge } from '../ai/video.js';
import { colourPhoto, cutOutSubject, eraseObject, imageOf, MAX_PIXELS, toCanvas } from '../ai/photo.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { drawCollage, drawPhoto, frameBox, FRAMES, objectSize, virtualSheet } from '../render/photo.js';
import { pointerDrag } from '../ui/dom.js';
import { paintPreviews } from '../ui/library.js';
import { dragCrop, mimeOf } from './converter.js';
import { btn, e, emptyState, loadImage, named, number, pickSources, readyEngine, resultPath, row, saveResult, section, seg, select, sendToEditor, slider, stamp, stem, toggle, Tool } from './kit.js';

const ADJUST = ['brightness', 'contrast', 'exposure', 'saturation', 'temperature', 'tint', 'highlights', 'shadows', 'sharpen', 'hue', 'vignette', 'grain'];
const ADJUST_ICONS = { brightness: 'adjBrightness', contrast: 'adjContrast', exposure: 'adjExposure', saturation: 'adjSaturation', temperature: 'adjTemperature', tint: 'adjTint', highlights: 'adjHighlights', shadows: 'adjShadows', sharpen: 'adjSharpen', hue: 'adjHue', vignette: 'adjVignette', grain: 'adjGrain' };
const MODES = [['adjust', 'adjustSliders'], ['filter', 'filters'], ['restore', 'restorePhoto'], ['erase', 'objectRemove'], ['portrait', 'smoothSkin'], ['background', 'aiCutout'], ['crop', 'cropClip'], ['insert', 'stickers'], ['frame', 'aspectPhoto']];
const FIRST_TOOL = { erase: 'brush', portrait: 'skin' };
const PORTRAIT = [['skin', 'smoothSkin'], ['heal', 'healBrush'], ['teeth', 'teeth'], ['redeye', 'redEye'], ['eyes', 'eye'], ['slim', 'hand'], ['makeup', 'lipstick']];
const RATIOS = { free: 0, original: -1, '1:1': 1, '4:5': 4 / 5, '3:4': 3 / 4, '4:3': 4 / 3, '2:3': 2 / 3, '3:2': 3 / 2, '9:16': 9 / 16, '16:9': 16 / 9, passport: 3.5 / 4.5 };
const SHEETS = { '1:1': 1, '4:5': 4 / 5, '3:4': 3 / 4, '4:3': 4 / 3, '2:3': 2 / 3, '3:2': 3 / 2, '9:16': 9 / 16, '16:9': 16 / 9 };
const OPTIONS = { format: 'jpg', quality: 92, brush: 60, strength: 60, method: 'fast', makeup: 'lips', lips: '#c02040', cheeks: '#f08080', eyes: '#7c5cc4', hair: '#7a3b1d', lookCat: 'basic', effectCat: 'basic' };
const HISTORY_PIXELS = 160_000_000;
const PAINTED = ['brush', 'lasso', 'unbrush', 'skin', 'teeth', 'makeup', 'redeye', 'heal'];

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const context = (canvas) => canvas.getContext('2d', { willReadFrequently: true });
const copyOf = (canvas, w = canvas.width, h = canvas.height) => { const c = canvasOf(w, h); const ctx = context(c); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(canvas, 0, 0, c.width, c.height); return c; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const toBlob = (canvas, type, quality) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('canvas'))), type, quality));
const thumb = (kind, id) => `<canvas data-preview="${kind}:${e(id)}" data-lazy width="96" height="54"></canvas>`;
const tile = (act, value, label, picture, active = false) => `<button type="button" class="ins-style ${active ? 'active' : ''}" data-act="${act}" data-value="${e(value)}" title="${e(label)}" aria-pressed="${active}">${picture}<span>${e(label)}</span></button>`;

export default class Photo extends Tool {
  id = 'photo';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...OPTIONS, ...(app.settings().tools.photo ?? {}) };
    this.s = null;
    this.past = [];
    this.future = [];
    this.mode = 'adjust';
    this.tool = '';
    this.zoom = 0; // 0: fits the window
    this.picked = null;
    this.cats = { text: 'titles', sticker: 'smileys', shape: 'basic', bg: 'solid', add: 'text' };
    this.restore = { denoise: 50, deblur: 50, scratches: 50, noise: 40, colour: true, colorize: 100 };
    this.jobs = new Map();
    host.addEventListener('pointerdown', (event) => this.press(event));
    host.addEventListener('pointermove', (event) => this.hover(event));
    host.addEventListener('wheel', (event) => this.wheel(event), { passive: false });
    const paste = (event) => {
      if (host.hidden || !host.isConnected || !host.offsetParent || event.target.closest?.('input, textarea')) return;
      const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      event.preventDefault();
      const source = { name: `photo-${stamp()}.png`, file: files[0], size: files[0].size };
      if (this.s) this.addPicture(source); else this.load(source);
    };
    document.addEventListener('paste', paste, true);
    const resize = new ResizeObserver(() => { if (this.$('.ph-stage')) this.layout(); });
    resize.observe(host);
    this.stops.push(() => document.removeEventListener('paste', paste, true), () => resize.disconnect(), () => this.worker?.terminate());
  }

  save() { this.app.updateSettings({ tools: { ...this.app.settings().tools, photo: { ...this.o } } }, { quiet: true }); }
  get busy() { return Boolean(this.working); }
  status() { return this.s && !this.collage ? (({ W, H }) => [['sameSize', `${W} × ${H}`]])(frameBox(this.s.frame, this.s.base.width, this.s.base.height)) : []; }

  // ───────────────────────── opening

  async open(params) {
    if (params.collage) return this.startCollage(params.collage);
    if (params.sources?.length) return this.load(params.sources[0]);
    if (params.canvas) return this.begin(params.canvas, params.name);
    return undefined;
  }
  async drop(sources) {
    if (this.collage) return this.addToCollage(sources);
    if (this.s && this.mode === 'insert') return this.addPicture(sources[0]);
    return sources.length > 1 ? this.startCollage(sources) : this.load(sources[0]);
  }
  async on_open() { const [source] = await pickSources(this.app, ['image'], { multiple: false }); if (source) await this.load(source); }
  async load(source) { await this.during(async () => { const image = await loadImage(source); this.begin(limited(image, MAX_PIXELS), source.name); }); }
  begin(canvas, name = `photo-${stamp()}.png`) {
    this.collage = null;
    this.name = name;
    this.original = canvas;
    this.past = [];
    this.future = [];
    this.picked = null;
    this.zoom = 0;
    this.mask = null;
    this.s = { base: canvas, cutFrom: null, adjust: {}, filter: 'none', filterAmount: 100, effects: [], objects: [], background: { kind: 'none' }, frame: { kind: 'none', size: 5, color: '#ffffff' } };
    this.setMode('adjust', true);
  }

  // ───────────────────────── history (pictures are shared between the steps)

  get canUndo() { return this.past.length > 0 && !this.working; }
  get canRedo() { return this.future.length > 0 && !this.working; }
  /** A new state: `change` is laid over the present one. `key` joins a run of small changes into one step. */
  commit(change, { key = null, live = false } = {}) {
    if (!(key && key === this.lastKey)) {
      this.past.push(this.s);
      this.future = [];
      const seen = new Set();
      let sum = 0;
      for (let i = this.past.length - 1; i >= 0; i -= 1) {
        for (const c of [this.past[i].base, this.past[i].cutFrom]) if (c && !seen.has(c)) { seen.add(c); sum += c.width * c.height; }
        if ((sum > HISTORY_PIXELS && i < this.past.length - 2) || i < this.past.length - 200) { this.past.splice(0, i + 1); break; }
      }
    }
    this.lastKey = key;
    this.s = { ...this.s, ...change };
    if (change.base) this.thumbs = null;
    if (live) this.paint(); else this.refresh();
  }
  step(from, to) {
    if (!from.length) return;
    to.push(this.s);
    this.s = from.pop();
    this.lastKey = null;
    this.thumbs = null;
    this.mask = null;
    if (!this.s.objects.some((o) => o.id === this.picked)) this.picked = null;
    this.crop = this.mode === 'crop' ? this.freshCrop() : null;
    this.refresh();
    this.layout();
  }
  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }
  on_undo() { this.undo(); }
  on_redo() { this.redo(); }

  // ───────────────────────── pixel work

  /** Runs `task` with the stage covered; the buttons rest meanwhile. */
  async during(task) {
    if (this.working) return undefined;
    this.working = true;
    this.$('.ph-busy')?.removeAttribute('hidden');
    this.host.classList.add('ph-working');
    try { return await task(); } finally { this.working = false; this.host.classList.remove('ph-working'); this.$('.ph-busy')?.setAttribute('hidden', ''); this.app.renderStatus?.(); }
  }
  op(op, image, { mask, options } = {}) {
    if (!this.worker) {
      this.worker = new Worker(new URL('../media/photo-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => { const job = this.jobs.get(data.id); this.jobs.delete(data.id); if (data.error) job?.no(new Error(data.error)); else job?.ok(data.image); };
      this.worker.onerror = (event) => { for (const job of this.jobs.values()) job.no(new Error(event.message || 'worker')); this.jobs.clear(); this.worker = null; };
    }
    const id = (this.jobId = (this.jobId ?? 0) + 1);
    return new Promise((ok, no) => {
      this.jobs.set(id, { ok, no });
      this.worker.postMessage({ id, op, image: { data: image.data, width: image.width, height: image.height }, mask, options }, [image.data.buffer]);
    });
  }
  /** The whole picture through one operation. */
  whole(op, options) {
    return this.during(async () => {
      const result = await this.op(op, imageOf(this.s.base), { options });
      this.commit({ base: toCanvas(result) });
      return result;
    });
  }
  /** The part under a mask canvas through one operation. */
  async masked(op, maskCanvas, options, margin = 12) {
    const { width, height } = this.s.base;
    const mask = alphaOf(maskCanvas);
    const box = maskBox(mask, width, height, margin);
    if (!box) return;
    const part = context(maskCanvas).getImageData(box.x, box.y, box.w, box.h).data;
    const small = new Uint8ClampedArray(box.w * box.h);
    for (let p = 0; p < small.length; p += 1) small[p] = part[p * 4 + 3];
    const image = context(this.s.base).getImageData(box.x, box.y, box.w, box.h);
    const result = await this.op(op, image, { mask: small, options });
    const base = copyOf(this.s.base);
    context(base).putImageData(new ImageData(new Uint8ClampedArray(result.data), box.w, box.h), box.x, box.y);
    this.commit({ base });
  }

  on_auto() { return this.whole('autoEnhance', { strength: 1 }); }
  on_denoise() { return this.whole('denoise', { strength: this.restore.denoise }); }
  on_deblur() { return this.whole('deblur', { strength: this.restore.deblur }); }
  async on_old() {
    const result = await this.whole('restoreOld', { scratches: this.restore.scratches, noise: this.restore.noise, colour: this.restore.colour });
    if (result && this.restore.scratches) this.app.notify('info', t(result.found ? 'photo.scratchesFound' : 'photo.scratchesNone'));
  }

  /** An AI step: downloads its model when needed (after asking), shows progress, makes one new state. */
  async smart(id, glyph, task) {
    const purpose = t(`ai.purposePhoto.${id}`);
    if (!await this.app.ai.ensurePack(id === 'people' ? { cutout: true } : { photo: id }, purpose)) return;
    await this.during(async () => {
      const change = await this.app.ai.withProgress({ title: purpose, icon: glyph, text: t('photo.working') }, ({ signal, post }) => task({ signal, onProgress: (done) => post({ text: t('photo.working'), done, total: 1 }) }));
      if (change) this.commit(change);
    });
    this.layout();
  }
  on_upscale(value) {
    const scale = Number(value);
    const { base, cutFrom } = this.s;
    if (base.width * base.height * scale * scale > MAX_PIXELS) { this.app.notify('error', t('photo.tooLarge')); return undefined; }
    return this.smart('upscale', 'upscale', async (o) => {
      const big = await enlarge(base, scale, o);
      return { base: big, cutFrom: cutFrom ? copyOf(cutFrom, big.width, big.height) : null };
    });
  }
  on_colorize() { return this.smart('colorize', 'colorize', async (o) => ({ base: await colourPhoto(this.s.base, { strength: this.restore.colorize, ...o }) })); }
  on_cutout(what) {
    return this.smart(what, 'aiCutout', async (o) => {
      const from = this.s.cutFrom ?? this.s.base;
      return { base: await cutOutSubject(from, what, o), cutFrom: from };
    });
  }
  async on_erase() {
    const mask = this.mask;
    if (!mask || !maskBox(alphaOf(mask), mask.width, mask.height)) return;
    if (this.o.method === 'ai') await this.smart('erase', 'objectRemove', async (o) => { const base = await eraseObject(this.s.base, alphaOf(mask), o); this.mask = null; return { base }; });
    else await this.during(async () => { await this.masked('inpaint', mask, {}, Math.round(0.12 * Math.max(mask.width, mask.height)) + 40); this.mask = null; });
    this.drawOver();
  }
  on_clearMask() { this.mask = null; this.drawOver(); }

  // ───────────────────────── crop, turn, size

  freshCrop() { return { box: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, ratio: 'free' }; }
  /** The same change of shape for the picture, what it was cut from, and the places of the objects. */
  reshape(draw, place) {
    const { base, cutFrom, objects } = this.s;
    this.mask = null;
    this.commit({ base: draw(base), cutFrom: cutFrom && draw(cutFrom), objects: objects.map((o) => ({ ...o, ...place(o) })) });
    this.crop = this.mode === 'crop' ? this.freshCrop() : null;
    this.refresh();
    this.layout();
  }
  on_turn(value) {
    const right = value === 'right';
    this.reshape((from) => { const c = canvasOf(from.height, from.width); const ctx = context(c); ctx.translate(c.width / 2, c.height / 2); ctx.rotate(right ? Math.PI / 2 : -Math.PI / 2); ctx.drawImage(from, -from.width / 2, -from.height / 2); return c; },
      (o) => ({ x: right ? 1 - o.y : o.y, y: right ? o.x : 1 - o.x, rotation: o.rotation + (right ? 90 : -90) }));
  }
  on_flip(value) {
    const across = value === 'h';
    this.reshape((from) => { const c = canvasOf(from.width, from.height); const ctx = context(c); ctx.translate(across ? c.width : 0, across ? 0 : c.height); ctx.scale(across ? -1 : 1, across ? 1 : -1); ctx.drawImage(from, 0, 0); return c; },
      (o) => (across ? { x: 1 - o.x, rotation: -o.rotation } : { y: 1 - o.y, rotation: -o.rotation }));
  }
  on_crop() {
    const { box, angle } = this.crop;
    const { width: w, height: h } = this.s.base;
    const size = [Math.max(1, Math.round(box.w * w)), Math.max(1, Math.round(box.h * h))];
    const k = Math.min(w, h) / Math.min(...size);
    this.reshape((from) => { const c = canvasOf(...size); const ctx = context(c); ctx.imageSmoothingQuality = 'high'; ctx.translate(-box.x * w, -box.y * h); straighten(ctx, from, angle); return c; },
      (o) => ({ x: (o.x - box.x) / box.w, y: (o.y - box.y) / box.h, scale: o.scale * k }));
  }
  ratioOf(key) { const { width, height } = this.s.base; const r = RATIOS[key]; return r === 0 ? 0 : (r === -1 ? width / height : r) * (height / width); }
  on_resize() {
    const { width, height } = this.size;
    if (!(width > 0 && height > 0)) return;
    if (width * height > MAX_PIXELS) { this.app.notify('error', t('photo.tooLarge')); return; }
    this.reshape((from) => copyOf(from, width, height), () => ({}));
  }

  // ───────────────────────── objects

  get object() { return this.s?.objects.find((o) => o.id === this.picked) ?? null; }
  add(object) {
    const id = `o${Date.now()}${Math.floor(Math.random() * 1000)}`;
    this.picked = id;
    this.commit({ objects: [...this.s.objects, { id, x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, ...object }] });
  }
  change(change, options) { const id = this.picked; this.commit({ objects: this.s.objects.map((o) => (o.id === id ? { ...o, ...change } : o)) }, options); }
  on_addText(id) {
    const style = textStyleById(id || 'plain');
    if (this.object?.type === 'text') { const { content } = this.object.text; this.change({ text: { align: 'center', ...style.text, content } }); return; }
    this.add({ type: 'text', text: { align: 'center', ...style.text, content: style.text.content ?? t('photo.textStart') }, ...(style.transform?.y ? { y: style.transform.y } : {}) });
  }
  on_addSticker(id) { this.add({ type: 'sticker', sticker: { kind: id, color: '#e5484d' } }); }
  on_addShape(id) { this.add({ type: 'shape', shape: { kind: id, fill: '#3b82f6', stroke: '', strokeWidth: 0 } }); }
  async on_addPicture() { const [source] = await pickSources(this.app, ['image'], { multiple: false }); if (source) await this.addPicture(source); }
  async addPicture(source) { const image = await loadImage(source); this.setMode('insert'); this.add({ type: 'picture', canvas: limited(image, 12_000_000) }); }
  on_removeObject() { const id = this.picked; if (!this.object) return; this.picked = null; this.commit({ objects: this.s.objects.filter((o) => o.id !== id) }); }
  on_duplicateObject() { const o = this.object; if (o) this.add({ ...o, id: undefined, x: o.x + 0.04, y: o.y + 0.04 }); }
  on_frontObject() { const o = this.object; if (o) this.commit({ objects: [...this.s.objects.filter((x) => x !== o), o] }); }

  on_effect(id) {
    const on = this.s.effects.some((x) => x.id === id);
    this.commit({ effects: on ? this.s.effects.filter((x) => x.id !== id) : [...this.s.effects, { id, amount: EFFECTS.find((x) => x.id === id).def }] });
  }
  on_filter(id) { this.commit({ filter: id }); }
  on_resetAdjust() { this.commit({ adjust: {} }); }
  on_frame(kind) { this.commit({ frame: { ...this.s.frame, kind } }); this.layout(); }
  on_bg(value) { this.commit({ background: value === 'none' || value === 'blur' ? { kind: value, amount: 6 } : value === 'color' ? { kind: 'color', color: this.s.background.color ?? '#ffffff' } : { kind: 'generator', id: value, generator: backgroundById(value).generator } }); }
  async on_bgPicture() { const [source] = await pickSources(this.app, ['image'], { multiple: false }); if (source) { const image = await loadImage(source); this.commit({ background: { kind: 'picture', canvas: limited(image, 12_000_000) } }); } }

  // ───────────────────────── settings of the panel

  option(key, value, element, live) {
    const [group, name] = key.split('.');
    if (this.collage && group === 'collage') { this.collage[name] = value; if (name === 'ratio') this.layout(); if (live) this.paint(); else this.refresh(); return; }
    if (group === 'adjust') { this.commit({ adjust: { ...this.s.adjust, [name]: value } }, { key, live: true }); if (!live) this.lastKey = null; return; }
    if (key === 'filterAmount') { this.commit({ filterAmount: value }, { key, live: true }); if (!live) this.lastKey = null; return; }
    if (group === 'effect') { this.commit({ effects: this.s.effects.map((x) => (x.id === name ? { ...x, amount: value / 100 } : x)) }, { key, live: true }); if (!live) this.lastKey = null; return; }
    if (group === 'frame') { this.commit({ frame: { ...this.s.frame, [name]: value } }, { key, live: true }); this.layout(); if (!live) this.lastKey = null; return; }
    if (group === 'bg') { this.commit({ background: { ...this.s.background, ...(name === 'color' ? { kind: 'color', color: value } : { [name]: value }) } }, { key, live: true }); if (!live) this.lastKey = null; return; }
    if (group === 'restore') { this.restore[name] = value; return; }
    if (group === 'cat') { this.cats[name] = value; this.refresh(); return; }
    if (group === 'object') {
      const o = this.object;
      if (!o) return;
      const change = ['opacity', 'scale'].includes(name) ? { [name]: value / 100 } : name === 'rotation' ? { rotation: value } : o.type === 'text' ? { text: { ...o.text, [name]: value, ...(name === 'color' ? { gradient: '' } : {}) } } : o.type === 'shape' ? { shape: { ...o.shape, [name]: value } } : { sticker: { ...o.sticker, [name]: value } };
      this.change(change, { key: `${key}${o.id}`, live: true });
      if (!live) this.lastKey = null;
      return;
    }
    if (group === 'crop') {
      if (name === 'angle') this.crop.angle = value;
      if (name === 'ratio') {
        this.crop.ratio = value;
        const r = this.ratioOf(value);
        if (r) { const w = Math.min(1, r); this.crop.box = { w, h: w / r, x: (1 - w) / 2, y: (1 - w / r) / 2 }; }
      }
      this.paint();
      return;
    }
    if (group === 'size') {
      const k = this.s.base.width / this.s.base.height;
      this.size = name === 'width' ? { width: value, height: Math.max(1, Math.round(value / k)) } : { width: Math.max(1, Math.round(value * k)), height: value };
      for (const side of ['width', 'height']) { const el = this.$(`[data-opt="size.${side}"]`); if (el && side !== name) el.value = this.size[side]; }
      return;
    }
    if (key === 'tool') { this.tool = value; this.refresh(); this.drawOver(); return; }
    this.o[key] = value;
    if (!live) this.save();
    if (key === 'format' || key === 'makeup') this.refresh(true);
    if (key === 'brush') this.drawOver();
  }

  on_tool(value) { this.tool = value; this.refresh(); this.drawOver(); }
  on_mode(value) { this.setMode(value); }
  setMode(mode, whole = false) {
    const was = this.mode;
    this.mode = mode;
    this.tool = FIRST_TOOL[mode] ?? '';
    if (mode !== 'erase') this.mask = null;
    if (mode !== 'insert') this.picked = null;
    this.crop = mode === 'crop' ? this.freshCrop() : null;
    this.size = this.s ? { width: this.s.base.width, height: this.s.base.height } : null;
    this.lastKey = null;
    if (whole || !this.$('.ph-stage')) this.render();
    else { this.refresh(); if (was !== mode) { const side = this.$('.tk-side'); if (side) side.scrollTop = 0; } this.layout(); }
  }

  // ───────────────────────── the screen

  render() {
    if (!this.s && !this.collage) {
      this.frame({ stage: `<div class="ph-busy" hidden><span class="tk-bar endless"><b></b></span><b>${e(t('photo.working'))}</b></div>${emptyState('toolPhoto', t('photo.emptyTitle'), t('photo.emptyHint'), btn('open', 'folderOpen', t('photo.open'), { primary: true }) + btn('collage', 'collage', t('photo.collage')))}` });
      return;
    }
    this.frame({
      actions: '<span class="ph-actions"></span>',
      stage: `<div class="ph-stage"><div class="ph-view"><canvas class="ph-main"></canvas><canvas class="ph-over"></canvas><div class="tk-crop" hidden>${['nw', 'ne', 'sw', 'se'].map((c) => `<i data-corner="${c}"></i>`).join('')}</div></div></div><div class="ph-busy" ${this.working ? '' : 'hidden'}><span class="tk-bar endless"><b></b></span><b>${e(t('photo.working'))}</b></div>`,
      side: '<div class="ph-side"></div>',
      foot: '<span class="ph-foot"></span>',
    });
    this.refresh(true);
    this.layout();
  }
  /** The panel, the buttons and the picture after a change (the stage stays as it is). */
  refresh() {
    const side = this.$('.ph-side');
    if (!side) { this.render(); return; }
    const scroller = this.$('.tk-side');
    const tops = [scroller.scrollTop, this.$('.ins-style-grid')?.scrollTop ?? 0];
    const folds = new Map([...side.querySelectorAll('details[data-section]')].map((d) => [d.dataset.section, d.open]));
    const typing = side.contains(document.activeElement) ? document.activeElement.dataset.opt : null;
    side.innerHTML = this.collage ? this.collageHtml() : this.sideHtml();
    for (const d of side.querySelectorAll('details[data-section]')) if (folds.has(d.dataset.section)) d.open = folds.get(d.dataset.section);
    scroller.scrollTop = tops[0];
    const grid = this.$('.ins-style-grid');
    if (grid) grid.scrollTop = tops[1];
    if (typing) side.querySelector(`[data-opt="${typing}"]`)?.focus();
    this.$('.ph-actions').innerHTML = this.actionsHtml();
    this.$('.ph-foot').innerHTML = this.footHtml();
    paintPreviews(side, { language: this.app.language() });
    this.paintThumbs();
    this.paint();
    this.app.renderStatus?.();
    this.app.renderToolbarState?.();
  }

  actionsHtml() {
    if (this.collage) return btn('addPhotos', 'pictureAdd', t('photo.addPhotos')) + btn('closeCollage', 'close', t('photo.collageClose'));
    return btn('undo', 'undo', t('action.undo'), { only: true, disabled: !this.past.length }) + btn('redo', 'redo', t('action.redo'), { only: true, disabled: !this.future.length })
      + btn('open', 'folderOpen', t('photo.another')) + btn('collage', 'collage', t('photo.collage'));
  }
  footHtml() {
    const format = formatOf(this.o.format);
    const lossy = ['jpg', 'webp', 'avif'].includes(this.o.format);
    const zoom = this.collage ? '' : `${btn('zoomOut', 'zoomOut', t('action.zoomOut'), { only: true })}${btn('zoomFit', 'fitPage', t('photo.fit'), { only: true })}${btn('zoomIn', 'zoomIn', t('action.zoomIn'), { only: true })}<button type="button" class="button" data-hold="compare" title="${e(t('photo.compare'))}">${icon('compareBefore')}<span>${e(t('photo.compare'))}</span></button>`;
    return `${zoom}<span class="grow"></span>${btn('copy', 'copy', t('photo.copy'), { only: true })}${btn('toEditor', 'clapper', t('tools.toEditor'), { only: true })}
      ${this.collage ? btn('editCollage', 'toolPhoto', t('photo.collageEdit')) : ''}
      <span class="ph-format">${select('format', IMAGE_FORMATS.map((f) => [f.id, f.name ?? f.label ?? f.id.toUpperCase()]), format.id)}</span>${lossy ? `<span class="ph-quality">${slider('quality', this.o.quality, 30, 100, { unit: '%' })}</span>` : ''}
      ${btn('save', 'save', t('photo.save'), { primary: true })}`;
  }

  sideHtml() {
    const modes = `<div class="tk-three ph-modes">${MODES.map(([id, glyph]) => btn('mode', glyph, t(`photo.mode.${id}`), { value: id, active: this.mode === id })).join('')}</div>`;
    return modes + this[`side_${this.mode}`]();
  }
  brushRow() { return row(t('photo.brush'), slider('brush', this.o.brush, 5, 300), { glyph: 'dot' }); }
  side_adjust() {
    return `<div class="tk-two">${btn('auto', 'magicWand', t('photo.auto'), { primary: true })}${btn('resetAdjust', 'refresh', t('photo.reset'))}</div>`
      + section(t('photo.mode.adjust'), 'adjustSliders', ADJUST.map((k) => row(t(`adjust.${k}`), slider(`adjust.${k}`, this.s.adjust[k] ?? 0, ['sharpen', 'grain'].includes(k) ? 0 : -100, 100), { glyph: ADJUST_ICONS[k] })).join(''));
  }
  side_filter() {
    const s = this.s;
    const menu = (key, cats, list) => row(t('textCat.category'), select(key, cats.map((c) => [c.id, `${named(c)} (${list.filter((x) => x.cat === c.id).length})`]), this.o[key]), { glyph: 'filter' });
    const looks = FILTERS.filter((f, i) => !i || f.cat === this.o.lookCat);
    const all = EFFECTS.filter((x) => SHADER_EFFECTS.includes(x.id) || EXTRA_EFFECTS.includes(x.id));
    return section(t('photo.mode.filter'), 'filters', `${menu('lookCat', LOOK_CATEGORIES, FILTERS)}<div class="ins-style-grid ph-looks">${looks.map((f) => tile('filter', f.id, named(f), `<canvas data-look="filter:${f.id}" width="96" height="54"></canvas>`, s.filter === f.id)).join('')}</div>${s.filter !== 'none' ? row(t('photo.filterAmount'), slider('filterAmount', s.filterAmount, 0, 100, { unit: '%' })) : ''}`, { id: 'filter' })
      + section(t('photo.effects'), 'effects', `${s.effects.map((x) => row(named(EFFECTS.find((f) => f.id === x.id)), slider(`effect.${x.id}`, Math.round(x.amount * 100), 0, 100, { unit: '%' }))).join('')}${menu('effectCat', EFFECT_CATEGORIES, all)}<div class="ins-style-grid ph-looks">${all.filter((x) => x.cat === this.o.effectCat).map((x) => tile('effect', x.id, named(x), `<canvas data-look="effect:${x.id}" width="96" height="54"></canvas>`, s.effects.some((y) => y.id === x.id))).join('')}</div>`, { id: 'effects' });
  }
  side_restore() {
    const r = this.restore;
    const note = (key) => `<p class="tk-note">${e(t(key))}</p>`;
    return section(t('photo.upscale'), 'upscale', `${note('photo.upscaleNote')}<div class="ph-stack">${[1, 2, 4, 8].map((n) => btn('upscale', ['sparkles', 'zoomIn', 'fullscreen', '', 'aiUpscale'][n >> 1], t(`photo.upscale${n}`), { value: n })).join('')}</div>`, { id: 'upscale' })
      + section(t('photo.denoise'), 'denoise', `${row(t('photo.strength'), slider('restore.denoise', r.denoise, 5, 100))}<div class="ph-stack">${btn('denoise', 'check', t('photo.apply'))}</div>`, { id: 'denoise' })
      + section(t('photo.deblur'), 'fxSharpen', `${row(t('photo.strength'), slider('restore.deblur', r.deblur, 5, 100))}<div class="ph-stack">${btn('deblur', 'check', t('photo.apply'))}</div>`, { id: 'deblur' })
      + section(t('photo.old'), 'restorePhoto', `${note('photo.oldNote')}${row(t('photo.scratches'), slider('restore.scratches', r.scratches, 0, 100))}${row(t('photo.noise'), slider('restore.noise', r.noise, 0, 100))}${row(t('photo.freshColour'), toggle('restore.colour', r.colour, t('photo.freshColour')))}<div class="ph-stack">${btn('old', 'check', t('photo.apply'))}</div>`, { id: 'old' })
      + section(t('photo.colorize'), 'colorize', `${note('photo.colorizeNote')}${row(t('photo.strength'), slider('restore.colorize', r.colorize, 20, 160, { unit: '%' }))}<div class="ph-stack">${btn('colorize', 'check', t('photo.apply'))}</div>`, { id: 'colorize' });
  }
  toolButtons(list, prefix = 'photo.tool.') { return list.map(([id, glyph]) => btn('tool', glyph, t(prefix + id), { value: id, active: this.tool === id })).join(''); }
  side_erase() {
    const touching = ['heal', 'clone'].includes(this.tool);
    return section(t('photo.eraseNow'), 'objectRemove', `<p class="tk-note">${e(t('photo.eraseNote'))}</p><div class="tk-three">${this.toolButtons([['brush', 'penDraw'], ['lasso', 'regionSelect'], ['unbrush', 'eraser']])}</div>
        ${touching ? '' : this.brushRow()}${row(t('photo.method'), select('method', [['fast', t('photo.method.fast')], ['ai', t('photo.method.ai')]], this.o.method))}
        <div class="tk-two">${btn('erase', 'objectRemove', t('photo.eraseNow'), { primary: true })}${btn('clearMask', 'clear', t('photo.clearMask'))}</div>`)
      + section(t('photo.touchUp'), 'healBrush', `<div class="tk-two">${this.toolButtons([['heal', 'healBrush'], ['clone', 'cloneStamp']])}</div>${touching ? `<p class="tk-note">${e(t(`photo.${this.tool}Note`))}</p>${this.brushRow()}` : ''}`);
  }
  side_portrait() {
    const makeup = this.tool === 'makeup';
    return section(t('photo.mode.portrait'), 'smoothSkin', `<div class="tk-two">${this.toolButtons(PORTRAIT)}</div><p class="tk-note">${e(t(this.tool === 'heal' ? 'photo.healNote' : `photo.note.${this.tool}`))}</p>
      ${makeup ? `${row(t('photo.tool.makeup'), select('makeup', ['lips', 'cheeks', 'eyes', 'hair'].map((id) => [id, t(`photo.makeup.${id}`)]), this.o.makeup), { glyph: 'lipstick' })}${row(t('photo.color'), `<input type="color" data-opt="${this.o.makeup}" value="${this.o[this.o.makeup]}" aria-label="${e(t('photo.color'))}" />`, { glyph: 'palette' })}` : ''}
      ${this.brushRow()}${['heal', 'redeye', 'slim'].includes(this.tool) ? '' : row(t('photo.strength'), slider('strength', this.o.strength, 5, 100), { glyph: 'opacity' })}`);
  }
  side_background() {
    const b = this.s.background;
    const groups = groupBackgrounds(BACKGROUNDS, []).filter((g) => g.items.length);
    const group = groups.find((g) => g.id === this.cats.bg) ?? groups[0];
    return section(t('ai.purposePhoto.subject'), 'aiCutout', `<p class="tk-note">${e(t('photo.cutNote'))}</p><div class="tk-two">${btn('cutout', 'user', t('photo.cutPeople'), { value: 'people', primary: true })}${btn('cutout', 'shapes', t('photo.cutSubject'), { value: 'subject', primary: true })}${this.toolButtons([['hide', 'eraser'], ['show', 'penDraw']])}</div>${['hide', 'show'].includes(this.tool) ? this.brushRow() : ''}`)
      + section(t('photo.newBackground'), 'railBackgrounds', `<div class="tk-two">${btn('bg', 'transparentBg', t('photo.bg.none'), { value: 'none', active: b.kind === 'none' })}${btn('bg', 'fxBlur', t('photo.bg.blur'), { value: 'blur', active: b.kind === 'blur', disabled: !this.s.cutFrom })}${btn('bgPicture', 'picture', t('photo.bg.picture'), { active: b.kind === 'picture' })}${btn('bg', 'fillColor', t('photo.bg.color'), { value: 'color', active: b.kind === 'color' })}</div>
        ${b.kind === 'blur' ? row(t('photo.strength'), slider('bg.amount', b.amount, 1, 20)) : ''}${b.kind === 'color' ? row(t('photo.color'), `<input type="color" data-opt="bg.color" value="${b.color}" aria-label="${e(t('photo.color'))}" />`) : ''}
        ${select('cat.bg', groups.map((g) => [g.id, `${named2(g)} (${g.items.length})`]), group.id)}<div class="ins-style-grid">${group.items.map((x) => tile('bg', x.id, named(x), thumb('background', x.id), b.id === x.id)).join('')}</div>`);
  }
  side_crop() {
    return section(t('photo.mode.crop'), 'cropClip', `${row(t('photo.ratio'), select('crop.ratio', Object.keys(RATIOS).map((id) => [id, t(`photo.ratio.${id}`, null, id)]), this.crop.ratio), { glyph: 'aspectMenu' })}${row(t('photo.straighten'), slider('crop.angle', this.crop.angle, -30, 30, { step: 0.5, unit: '°' }), { glyph: 'ruler' })}
        <div class="ph-stack">${btn('crop', 'check', t('photo.cropNow'), { primary: true })}</div><div class="tk-two">${btn('turn', 'rotateCcw', t('photo.turnLeft'), { value: 'left' })}${btn('turn', 'rotateCw', t('photo.turnRight'), { value: 'right' })}${btn('flip', 'flipH', t('photo.flipH'), { value: 'h' })}${btn('flip', 'flipV', t('photo.flipV'), { value: 'v' })}</div>`)
      + section(t('photo.resize'), 'sameSize', `${row(t('photo.width'), `${number('size.width', this.size.width, { min: 1, max: 30000, width: 92 })}<em>px</em>`)}${row(t('photo.height'), `${number('size.height', this.size.height, { min: 1, max: 30000, width: 92 })}<em>px</em>`)}<div class="ph-stack">${btn('resize', 'check', t('photo.apply'))}</div>`);
  }
  objectHtml() {
    const o = this.object;
    if (!o) return `<p class="tk-note">${e(t('photo.selectHint'))}</p>`;
    const color = (key, value) => row(t('photo.color'), `<input type="color" data-opt="object.${key}" value="${/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#ffffff'}" aria-label="${e(t('photo.color'))}" />`, { glyph: 'palette' });
    return section(t('photo.selected'), 'pointer', `${o.type === 'text' ? `<textarea data-opt="object.content" rows="3" aria-label="${e(t('photo.text'))}" spellcheck="false">${e(o.text.content)}</textarea>${row(t('photo.font'), `<select data-opt="object.font" data-icon="font">${this.app.fontOptions().map(([v, l]) => `<option value="${e(v)}" ${v === (o.text.font ?? '') ? 'selected' : ''}>${e(l)}</option>`).join('')}</select>`, { glyph: 'font' })}${color('color', o.text.color)}` : ''}
      ${o.type === 'shape' ? color('fill', o.shape.fill) : ''}
      ${row(t('photo.opacity'), slider('object.opacity', Math.round(o.opacity * 100), 5, 100, { unit: '%' }), { glyph: 'opacity' })}
      <div class="tk-three">${btn('duplicateObject', 'duplicate', t('photo.duplicate'))}${btn('frontObject', 'bringFront', t('photo.front'))}${btn('removeObject', 'trash', t('action.delete'), { danger: true })}</div>`);
  }
  side_insert() {
    const what = this.cats.add;
    const groups = what === 'text' ? TEXT_CATEGORIES.map((c) => ({ ...c, items: TEXT_STYLES.filter((s) => s.cat === c.id) })) : what === 'sticker' ? graphicGroups(STICKERS, STICKER_CATEGORIES) : graphicGroups(SHAPES, SHAPE_CATEGORIES);
    const group = groups.find((g) => g.id === this.cats[what]) ?? groups[0];
    const act = { text: 'addText', sticker: 'addSticker', shape: 'addShape' }[what];
    return this.objectHtml()
      + `<div class="tk-tabs">${seg('cat.add', [['text', t('photo.text'), 'textTitle'], ['sticker', t('photo.addSticker'), 'stickers'], ['shape', t('photo.addShape'), 'shapes']], what)}</div><div class="ph-stack">${btn('addPicture', 'pictureAdd', t('photo.addPicture'))}</div>
        ${select(`cat.${what}`, groups.map((g) => [g.id, `${named(g)} (${g.items.length})`]), group.id)}<div class="ins-style-grid ph-tall">${group.items.map((x) => tile(act, x.id, named(x), thumb(what, x.id))).join('')}</div>`;
  }
  side_frame() {
    const f = this.s.frame;
    return section(t('photo.mode.frame'), 'aspectPhoto', `<div class="ins-style-grid ph-looks">${FRAMES.map((id) => tile('frame', id, t(`photo.frame.${id}`), `<canvas data-look="frame:${id}" width="96" height="54"></canvas>`, f.kind === id)).join('')}</div>
      ${f.kind === 'none' ? '' : row(t('photo.frameSize'), slider('frame.size', f.size, 1, 15, { unit: '%' }))}${['solid', 'double', 'polaroid', 'vignette'].includes(f.kind) ? row(t('photo.color'), `<input type="color" data-opt="frame.color" value="${f.color}" aria-label="${e(t('photo.color'))}" />`) : ''}`);
  }

  /** The small pictures of the filters, effects and frames: this photo with each of them. */
  paintThumbs() {
    const list = this.host.querySelectorAll('canvas[data-look]');
    if (!list.length) return;
    if (!this.thumbs) { const c = canvasOf(192, 108); const ctx = context(c); const { width, height } = this.s.base; const k = Math.max(192 / width, 108 / height); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(this.s.base, (192 - width * k) / 2, (108 - height * k) / 2, width * k, height * k); this.thumbs = c; }
    const plain = { ...this.s, base: this.thumbs, cutFrom: null, objects: [], effects: [], filter: 'none', filterAmount: 100, background: { kind: 'none' }, frame: { kind: 'none' } };
    for (const canvas of list) {
      const [kind, id] = canvas.dataset.look.split(':');
      const s = { ...plain, ...(kind === 'filter' ? { filter: id } : kind === 'effect' ? { effects: [{ id, amount: EFFECTS.find((x) => x.id === id).def }] } : { frame: { kind: id, size: 7, color: '#f5f5f4' } }) };
      const box = frameBox(s.frame, 192, 108);
      const work = canvasOf(box.W, box.H);
      drawPhoto(work.getContext('2d'), s, box.W, box.H);
      const ctx = canvas.getContext('2d');
      const k = Math.min(96 / box.W, 54 / box.H);
      ctx.clearRect(0, 0, 96, 54);
      ctx.drawImage(work, (96 - box.W * k) / 2, (54 - box.H * k) / 2, box.W * k, box.H * k);
    }
  }

  // ───────────────────────── the picture on the screen

  /** The sheet now shown: its size in picture pixels, and where the picture is on it. */
  get sheet() {
    if (this.collage) { const r = SHEETS[this.collage.ratio]; const w = r >= 1 ? 2400 : Math.round(2400 * r); return { W: w, H: Math.round(w / r), x: 0, y: 0 }; }
    return frameBox(this.crop ? { kind: 'none' } : this.s.frame, this.s.base.width, this.s.base.height);
  }
  get scale() {
    const stage = this.$('.ph-stage');
    const { W, H } = this.sheet;
    const fit = Math.min((stage.clientWidth - 28) / W, (stage.clientHeight - 28) / H);
    return this.zoom || Math.min(fit, W < 400 && H < 400 ? 4 : 1.5);
  }
  layout() {
    const view = this.$('.ph-view');
    if (!view) return;
    const { W, H } = this.sheet;
    const k = this.scale;
    const [w, h] = [Math.max(1, W * k), Math.max(1, H * k)];
    view.style.width = `${w}px`;
    view.style.height = `${h}px`;
    const dense = Math.min(globalThis.devicePixelRatio || 1, 2);
    const most = Math.min(1, 3200 / Math.max(w * dense, h * dense));
    const size = this.collage || w * dense < W ? [w * dense * most, h * dense * most] : [W, H];
    for (const c of view.querySelectorAll('canvas')) { c.width = Math.max(1, Math.round(size[0])); c.height = Math.max(1, Math.round(size[1])); }
    this.paint(true);
  }
  paint(now = false) {
    if (!now) { if (!this.asked) { this.asked = true; requestAnimationFrame(() => { this.asked = false; this.paint(true); }); } return; }
    const main = this.$('.ph-main');
    if (!main || (!this.s && !this.collage)) return;
    const ctx = main.getContext('2d');
    if (this.collage) { this.cells = drawCollage(ctx, { ...this.collage, cells: this.collageCells }, main.width, main.height); return; }
    const { W } = this.sheet;
    if (this.$(`.ph-view`).dataset.sheet !== `${W}x${this.sheet.H}`) { this.$('.ph-view').dataset.sheet = `${W}x${this.sheet.H}`; this.layout(); return; }
    if (this.comparing) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, main.width, main.height);
      const { width, height } = this.original;
      const k = Math.min(main.width / width, main.height / height);
      ctx.drawImage(this.original, (main.width - width * k) / 2, (main.height - height * k) / 2, width * k, height * k);
    } else if (this.crop) {
      const turned = canvasOf(main.width, main.height);
      const c = turned.getContext('2d');
      c.scale(main.width / this.s.base.width, main.height / this.s.base.height);
      c.imageSmoothingQuality = 'high';
      straighten(c, this.s.base, this.crop.angle);
      drawPhoto(ctx, { ...this.s, base: turned }, main.width, main.height, { plain: true });
    } else drawPhoto(ctx, this.s, main.width, main.height, { picture: this.work ?? this.s.base });
    const box = this.$('.tk-crop');
    box.hidden = !this.crop || this.comparing;
    if (this.crop) Object.assign(box.style, ...['x', 'y', 'w', 'h'].map((k, i) => ({ [['left', 'top', 'width', 'height'][i]]: `${this.crop.box[k] * 100}%` })));
    this.drawOver();
  }

  /** What lies over the picture: the painted area, the brush, the chosen object's box. */
  drawOver() {
    const over = this.$('.ph-over');
    if (!over || this.collage) return;
    const ctx = over.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, over.width, over.height);
    if (this.comparing || this.crop) return;
    const { W, x, y } = this.sheet;
    const k = over.width / W;
    const shown = this.stroke && PAINTED.includes(this.tool) && !['brush', 'lasso', 'unbrush'].includes(this.tool) ? this.stroke : this.mask;
    if (shown) { ctx.globalAlpha = 0.5; ctx.drawImage(shown, x * k, y * k, shown.width * k, shown.height * k); ctx.globalAlpha = 1; }
    const css = over.width / Math.max(1, over.clientWidth);
    if (this.lassoPath?.length > 1) { ctx.beginPath(); this.lassoPath.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo']((px + x) * k, (py + y) * k)); ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2 * css; ctx.stroke(); }
    const circle = (px, py, r, color) => { ctx.beginPath(); ctx.arc((px + x) * k, (py + y) * k, r * k, 0, Math.PI * 2); ctx.lineWidth = 3 * css; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.stroke(); ctx.lineWidth = 1.4 * css; ctx.strokeStyle = color; ctx.stroke(); };
    if (this.at && this.tool && this.tool !== 'lasso') circle(...this.at, this.radius, '#ffffff');
    if (this.tool === 'clone' && this.cloneFrom) { const from = this.cloneMoved && this.at ? [this.at[0] + this.cloneMoved[0], this.at[1] + this.cloneMoved[1]] : this.cloneFrom; circle(...from, this.radius, '#facc15'); }
    const o = this.mode === 'insert' ? this.object : null;
    if (o) {
      const box = this.boxOf(o);
      ctx.save();
      ctx.translate((box.x + x) * k, (box.y + y) * k);
      ctx.rotate((o.rotation * Math.PI) / 180);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.6 * css;
      ctx.strokeRect((-box.w / 2) * k, (-box.h / 2) * k, box.w * k, box.h * k);
      ctx.beginPath();
      ctx.arc((box.w / 2) * k, (box.h / 2) * k, 8 * css, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
  /** An object's middle and size in picture pixels. */
  boxOf(o) {
    const { width, height } = this.s.base;
    const sheet = virtualSheet(width, height);
    const size = objectSize(o, sheet);
    return { x: o.x * width, y: o.y * height, w: size.w * o.scale * sheet.k, h: size.h * o.scale * sheet.k };
  }
  /** The brush's radius in picture pixels: the slider counts for a picture whose long side is 1600. */
  get radius() { return (this.o.brush / 2) * (Math.max(this.s.base.width, this.s.base.height) / 1600); }

  on_zoomIn() { this.zoomTo(this.scale * 1.3); }
  on_zoomOut() { this.zoomTo(this.scale / 1.3); }
  on_zoomFit() { this.zoom = 0; this.layout(); }
  zoomTo(k, event = null) {
    const stage = this.$('.ph-stage');
    const view = this.$('.ph-view');
    const rect = view.getBoundingClientRect();
    const frame = stage.getBoundingClientRect();
    const [cx, cy] = event ? [event.clientX, event.clientY] : [frame.left + frame.width / 2, frame.top + frame.height / 2];
    const [fx, fy] = [(cx - rect.left) / rect.width, (cy - rect.top) / rect.height];
    const { W } = this.sheet;
    this.zoom = clamp(k, Math.min(0.02, 100 / W), 16);
    this.layout();
    const next = view.getBoundingClientRect();
    stage.scrollLeft += next.left + fx * next.width - cx;
    stage.scrollTop += next.top + fy * next.height - cy;
  }
  wheel(event) {
    if (!event.target.closest('.ph-stage')) return;
    event.preventDefault();
    if (this.collage) {
      const i = this.cellAt(event);
      const item = this.collage.items[i];
      if (item) { item.zoom = clamp(item.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), 1, 6); this.paint(); }
      return;
    }
    this.zoomTo(this.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15), event);
  }

  // ───────────────────────── the pointer

  /** The pointer's place in picture pixels. */
  place(event) {
    const rect = this.$('.ph-view').getBoundingClientRect();
    const { W, H, x, y } = this.sheet;
    return [((event.clientX - rect.left) / rect.width) * W - x, ((event.clientY - rect.top) / rect.height) * H - y];
  }
  hover(event) {
    if (!this.s || this.collage) return;
    const inside = event.target.closest?.('.ph-stage');
    const had = this.at;
    this.at = inside ? this.place(event) : null;
    const stage = this.$('.ph-stage');
    if (stage) stage.classList.toggle('brushing', Boolean(this.tool));
    if (this.tool && (this.at || had)) this.drawOver();
  }
  press(event) {
    if (event.target.closest('[data-hold="compare"]')) {
      this.comparing = true;
      this.paint();
      const up = () => { this.comparing = false; this.paint(); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); };
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
      return;
    }
    const stage = event.target.closest('.ph-stage');
    if (!stage || this.working || event.button === 2) return;
    event.preventDefault();
    document.activeElement?.blur?.();
    if (this.collage) { this.pressCollage(event); return; }
    if (event.button === 1) { this.pan(event, stage); return; }
    if (this.crop) { this.pressCrop(event); return; }
    const at = this.place(event);
    this.at = at;
    if (!this.tool) { if (this.mode === 'insert') this.pressObject(event, at, stage); else this.pan(event, stage); return; }
    if (this.tool === 'lasso') this.pressLasso(event, at);
    else if (['brush', 'unbrush'].includes(this.tool)) this.pressMask(event, at);
    else if (this.tool === 'clone') this.pressClone(event, at);
    else if (['hide', 'show'].includes(this.tool)) this.pressAlpha(event, at);
    else if (this.tool === 'slim') this.pressPush(event, at);
    else if (this.tool === 'eyes') this.run('eye', at);
    else this.pressRetouch(event, at);
  }
  pan(event, stage) {
    const from = [stage.scrollLeft, stage.scrollTop];
    pointerDrag(event, { cursor: 'grabbing', threshold: 0, move: (dx, dy) => { stage.scrollLeft = from[0] - dx; stage.scrollTop = from[1] - dy; } });
  }
  pressCrop(event) {
    const el = this.$('.tk-crop');
    if (!el.contains(event.target)) return;
    const start = { ...this.crop.box };
    const rect = this.$('.ph-view').getBoundingClientRect();
    pointerDrag(event, { threshold: 0, move: (dx, dy) => { this.crop.box = dragCrop(start, event.target.dataset.corner, dx / rect.width, dy / rect.height, this.ratioOf(this.crop.ratio)); this.paint(); } });
  }
  objectAt([px, py]) {
    return [...this.s.objects].reverse().find((o) => {
      const b = this.boxOf(o);
      const a = (-o.rotation * Math.PI) / 180;
      const [dx, dy] = [px - b.x, py - b.y];
      return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2;
    });
  }
  pressObject(event, at, stage) {
    const { width, height } = this.s.base;
    const now = this.object;
    if (now) {
      // The round handle at the corner: size and angle together.
      const b = this.boxOf(now);
      const a = (now.rotation * Math.PI) / 180;
      const corner = [b.x + (b.w / 2) * Math.cos(a) - (b.h / 2) * Math.sin(a), b.y + (b.w / 2) * Math.sin(a) + (b.h / 2) * Math.cos(a)];
      if (Math.hypot(at[0] - corner[0], at[1] - corner[1]) * this.scale < 16) {
        const first = [Math.hypot(b.w, b.h) / 2, Math.atan2(b.h, b.w)];
        const key = `turn${Date.now()}`;
        pointerDrag(event, { threshold: 1, move: (dx, dy, ev) => {
          const p = this.place(ev);
          let rotation = ((Math.atan2(p[1] - b.y, p[0] - b.x) - first[1]) * 180) / Math.PI;
          if (!ev.altKey) for (const snap of [-180, -90, 0, 90, 180]) if (Math.abs(rotation - snap) < 4) rotation = snap;
          this.change({ rotation, scale: clamp(now.scale * (Math.hypot(p[0] - b.x, p[1] - b.y) / first[0]), 0.05, 20) }, { key, live: true });
        }, end: () => { this.lastKey = null; this.refresh(); } });
        return;
      }
    }
    const hit = this.objectAt(at);
    if (!hit) { this.picked = null; this.refresh(); this.pan(event, stage); return; }
    this.picked = hit.id;
    const key = `move${Date.now()}`;
    pointerDrag(event, { cursor: 'move', move: (dx, dy, ev) => {
      const p = this.place(ev);
      let [x, y] = [hit.x + (p[0] - at[0]) / width, hit.y + (p[1] - at[1]) / height];
      if (!ev.altKey) { if (Math.abs(x - 0.5) * width * this.scale < 6) x = 0.5; if (Math.abs(y - 0.5) * height * this.scale < 6) y = 0.5; }
      this.change({ x, y }, { key, live: true });
    }, end: () => { this.lastKey = null; this.refresh(); } });
    this.refresh();
  }

  blank() { return canvasOf(this.s.base.width, this.s.base.height); }
  /** A line of the brush from one point to the next. */
  line(ctx, a, b, { color = '#ef4444', soft = 0, erase = false } = {}) {
    ctx.save();
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    if (soft) {
      const r = this.radius;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, r * 0.25)));
      for (let i = 1; i <= n; i += 1) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
        const g = ctx.createRadialGradient(x, y, r * (1 - soft), x, y, r);
        g.addColorStop(0, color);
        g.addColorStop(1, `${color}00`);
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    } else { ctx.strokeStyle = color; ctx.lineWidth = this.radius * 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(b[0] + 0.01, b[1]); ctx.stroke(); }
    ctx.restore();
  }
  /** Follows the pointer: step(from, to) for each move, then done(). */
  follow(event, at, step, done) {
    let last = at;
    step(at, at);
    pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { const p = this.place(ev); this.at = p; step(last, p); last = p; }, end: () => done?.() });
  }
  pressMask(event, at) {
    this.mask ??= this.blank();
    const ctx = context(this.mask);
    this.follow(event, at, (a, b) => { this.line(ctx, a, b, { erase: this.tool === 'unbrush' }); this.drawOver(); });
  }
  pressLasso(event, at) {
    this.lassoPath = [at];
    this.follow(event, at, (a, b) => { this.lassoPath.push(b); this.drawOver(); }, () => {
      this.mask ??= this.blank();
      const ctx = context(this.mask);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      this.lassoPath.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...p));
      ctx.fill();
      this.lassoPath = null;
      this.drawOver();
    });
  }
  pressRetouch(event, at) {
    this.stroke = this.blank();
    const ctx = context(this.stroke);
    const hard = ['heal', 'redeye'].includes(this.tool);
    this.follow(event, at, (a, b) => { this.line(ctx, a, b, { soft: hard ? 0 : 0.5 }); this.drawOver(); }, () => this.run('retouch'));
  }
  on_retouch() {
    const { stroke, tool } = this;
    const strength = this.o.strength;
    const work = { skin: ['smoothSkin', { strength }, 40], teeth: ['whiten', { strength }, 8], redeye: ['redEye', undefined, 4], makeup: ['tintWith', { color: this.o[this.o.makeup], strength }, 4], heal: ['inpaint', {}, Math.round(this.radius * 4) + 40] }[tool];
    return this.during(async () => { try { await this.masked(work[0], stroke, work[1], work[2]); } finally { this.stroke = null; this.drawOver(); } });
  }
  /** An operation on the square around a point, at once. */
  around([x, y], reach, work) {
    const { width, height } = this.work;
    const box = { x: Math.max(0, Math.floor(x - reach)), y: Math.max(0, Math.floor(y - reach)) };
    box.w = Math.min(width, Math.ceil(x + reach)) - box.x;
    box.h = Math.min(height, Math.ceil(y + reach)) - box.y;
    if (box.w < 2 || box.h < 2) return;
    const ctx = context(this.work);
    const result = work(ctx.getImageData(box.x, box.y, box.w, box.h), x - box.x, y - box.y);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(result.data), box.w, box.h), box.x, box.y);
  }
  on_eye(at) {
    this.work = copyOf(this.s.base);
    this.around(at, this.radius * 1.2, (img, x, y) => bulge(img, { x, y, radius: this.radius, amount: this.o.strength / 300 }));
    this.finishWork();
  }
  finishWork() { const base = this.work; this.work = null; if (base) this.commit({ base }); }
  pressPush(event, at) {
    this.work = copyOf(this.s.base);
    this.follow(event, at, (a, b) => {
      const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!far) return;
      const most = Math.min(1, (this.radius * 0.5) / far);
      this.around(a, this.radius * 1.1, (img, x, y) => push(img, { x, y, dx: (b[0] - a[0]) * most * 0.6, dy: (b[1] - a[1]) * most * 0.6, radius: this.radius }));
      this.paint();
    }, () => this.finishWork());
  }
  pressClone(event, at) {
    if (event.altKey) { this.cloneFrom = at; this.cloneMoved = null; this.drawOver(); return; }
    if (!this.cloneFrom) { this.app.notify('info', t('photo.cloneFirst')); return; }
    this.cloneMoved ??= [this.cloneFrom[0] - at[0], this.cloneFrom[1] - at[1]];
    const [mx, my] = this.cloneMoved;
    const source = this.s.base;
    this.work = copyOf(source);
    const ctx = context(this.work);
    const r = Math.max(1, Math.ceil(this.radius));
    const stamp2 = canvasOf(2 * r, 2 * r);
    const s = stamp2.getContext('2d');
    this.follow(event, at, (a, b) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, r * 0.3)));
      for (let i = 1; i <= n; i += 1) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * i) / n - r, a[1] + ((b[1] - a[1]) * i) / n - r];
        s.globalCompositeOperation = 'source-over';
        s.clearRect(0, 0, 2 * r, 2 * r);
        s.drawImage(source, -(x + mx), -(y + my));
        s.globalCompositeOperation = 'destination-in';
        const g = s.createRadialGradient(r, r, r * 0.55, r, r, r);
        g.addColorStop(0, '#000');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        s.fillStyle = g;
        s.fillRect(0, 0, 2 * r, 2 * r);
        ctx.drawImage(stamp2, x, y);
      }
      this.paint();
    }, () => this.finishWork());
  }
  pressAlpha(event, at) {
    const from = this.s.cutFrom ?? this.s.base;
    const show = this.tool === 'show';
    const before = this.s.base;
    this.work = copyOf(before);
    const ctx = context(this.work);
    const stroke = this.blank();
    const s = context(stroke);
    this.follow(event, at, (a, b) => {
      if (!show) this.line(ctx, a, b, { soft: 0.35, erase: true });
      else {
        s.globalCompositeOperation = 'source-over';
        s.clearRect(0, 0, stroke.width, stroke.height);
        this.line(s, a, b, { soft: 0.35 });
        s.globalCompositeOperation = 'source-in';
        s.drawImage(from, 0, 0);
        ctx.drawImage(stroke, 0, 0);
      }
      this.paint();
    }, () => { const base = this.work; this.work = null; this.commit({ base, cutFrom: from }); });
  }

  key(event) {
    const k = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && k === 's') { if (this.s || this.collage) this.run('save'); return true; }
    if (event.ctrlKey || event.metaKey || event.altKey || !this.s || this.collage) return false;
    if ((k === 'delete' || k === 'backspace') && this.object) { this.on_removeObject(); return true; }
    if (k === 'escape' && (this.picked || this.mask)) { this.picked = null; this.mask = null; this.refresh(); return true; }
    if (k === 'enter' && this.crop) { this.on_crop(); return true; }
    if (k === '[' || k === ']') { this.o.brush = clamp(this.o.brush + (k === ']' ? 10 : -10), 5, 300); this.refresh(); return true; }
    if (k === '+' || k === '=') { this.on_zoomIn(); return true; }
    if (k === '-') { this.on_zoomOut(); return true; }
    if (k === '0') { this.on_zoomFit(); return true; }
    if (k.startsWith('arrow') && this.object) {
      const n = event.shiftKey ? 0.02 : 0.002;
      const o = this.object;
      this.change({ x: o.x + ({ arrowleft: -n, arrowright: n }[k] ?? 0), y: o.y + ({ arrowup: -n, arrowdown: n }[k] ?? 0) }, { key: `arrow${o.id}`, live: true });
      return true;
    }
    return false;
  }

  // ───────────────────────── saving

  finished() {
    const { W, H } = this.sheet;
    const canvas = canvasOf(W, H);
    if (this.collage) drawCollage(canvas.getContext('2d'), { ...this.collage, cells: this.collageCells }, canvas.width, canvas.height);
    else { const box = frameBox(this.s.frame, this.s.base.width, this.s.base.height); canvas.width = box.W; canvas.height = box.H; drawPhoto(canvas.getContext('2d'), this.s, box.W, box.H); }
    return canvas;
  }
  get resultName() { return this.collage ? `collage-${stamp()}` : `${stem(this.name)}-${t('photo.editedName')}`; }
  async on_save() {
    const format = formatOf(this.o.format);
    const name = `${this.resultName}.${format.ext}`;
    const canvas = this.finished();
    const own = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[format.id];
    let saved;
    if (own) {
      if (format.id === 'jpg') { const flat = canvasOf(canvas.width, canvas.height); const ctx = flat.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, flat.width, flat.height); ctx.drawImage(canvas, 0, 0); saved = await saveResult(this.app, await toBlob(flat, own, this.o.quality / 100), name, 'image'); } else saved = await saveResult(this.app, await toBlob(canvas, own, this.o.quality / 100), name, 'image');
    } else {
      const info = await readyEngine(this.app);
      if (!info) return;
      const png = await toBlob(canvas, 'image/png');
      saved = await this.during(async () => {
        const path = await resultPath(this.app, name, 'image');
        const result = await engine.run({ inputs: [{ name: 'photo.png', file: new File([png], 'photo.png', { type: 'image/png' }), size: png.size }], target: { ext: format.ext, path }, type: mimeOf(format),
          build: ({ inputs, output, passlog }) => convertSteps({ input: inputs[0], output, format: format.id, source: { kind: 'image', width: canvas.width, height: canvas.height }, options: { quality: this.o.quality }, encoders: info.encoders, passlog }).map((x) => x.args) });
        if (path) return path;
        return saveResult(this.app, await engine.blob(result, mimeOf(format)), name, 'image');
      });
    }
    this.app.notify('success', t('tools.saved', { name: String(saved).split(/[\\/]/).pop() }));
  }
  async on_copy() { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toBlob(this.finished(), 'image/png') })]); this.app.notify('success', t('photo.copied')); }
  async on_toEditor() { const name = `${this.resultName}.png`; const blob = await toBlob(this.finished(), 'image/png'); await sendToEditor(this.app, this.app.desktop ? [{ name, path: await saveResult(this.app, blob, name, 'image') }] : [{ name, file: blob, size: blob.size }]); }

  // ───────────────────────── collage

  async on_collage() { const sources = await pickSources(this.app, ['image']); if (sources.length) await this.startCollage(sources); }
  async startCollage(sources) {
    this.collage = { items: [], layout: 0, gap: 2, corner: 0, ratio: '1:1', background: { kind: 'color', color: '#ffffff' } };
    this.crop = null;
    this.tool = '';
    await this.addToCollage(sources);
  }
  async on_addPhotos() { await this.addToCollage(await pickSources(this.app, ['image'])); }
  async addToCollage(sources) {
    await this.during(async () => {
      for (const source of sources.slice(0, MOST - this.collage.items.length)) {
        try { this.collage.items.push({ canvas: limited(await loadImage(source), 8_000_000), zoom: 1, dx: 0, dy: 0 }); } catch (error) { this.app.showError('error.command', error, source.name); }
      }
    });
    if (!this.collage.items.length) this.collage = null;
    else this.collage.layout = 0;
    this.render();
  }
  get collageCells() { const list = layoutsFor(this.collage.items.length); return list[this.collage.layout] ?? list[0]; }
  on_layout(i) { this.collage.layout = Number(i); this.refresh(); }
  on_collageBg(id) { this.collage.background = { kind: 'generator', id, generator: backgroundById(id).generator }; this.refresh(); }
  on_removePhoto(i) { this.collage.items.splice(Number(i), 1); if (!this.collage.items.length) { this.on_closeCollage(); return; } this.collage.layout = 0; this.refresh(); }
  on_closeCollage() { this.collage = null; if (this.s) this.setMode(this.mode, true); else this.render(); }
  on_editCollage() { const canvas = this.finished(); this.begin(canvas, `collage-${stamp()}.png`); }
  collageHtml() {
    const c = this.collage;
    const groups = groupBackgrounds(BACKGROUNDS, []).filter((g) => g.items.length);
    const group = groups.find((g) => g.id === this.cats.bg) ?? groups[0];
    const small = (cells) => `<svg viewBox="0 0 48 48" aria-hidden="true">${cells.map(([x, y, w, h]) => `<rect x="${(x * 46 + 2).toFixed(1)}" y="${(y * 46 + 2).toFixed(1)}" width="${(w * 46 - 2).toFixed(1)}" height="${(h * 46 - 2).toFixed(1)}" rx="1.5"/>`).join('')}</svg>`;
    return `<p class="tk-note">${e(t('photo.collageHint'))}</p>`
      + section(t('photo.layout'), 'layout', `<div class="ph-layouts">${layoutsFor(c.items.length).map((cells, i) => `<button type="button" class="${i === c.layout ? 'active' : ''}" data-act="layout" data-value="${i}" aria-label="${e(`${t('photo.layout')} ${i + 1}`)}" title="${e(`${t('photo.layout')} ${i + 1}`)}">${small(cells)}</button>`).join('')}</div>
        ${row(t('photo.sheet'), select('collage.ratio', Object.keys(SHEETS).map((k) => [k, k]), c.ratio), { glyph: 'aspectMenu' })}${row(t('photo.gap'), slider('collage.gap', c.gap, 0, 10, { step: 0.5, unit: '%' }), { glyph: 'distributeH' })}${row(t('photo.corner'), slider('collage.corner', c.corner, 0, 50, { unit: '%' }), { glyph: 'rounding' })}`)
      + section(t('photo.addPhotos'), 'picture', `<div class="ph-photos">${c.items.map((item, i) => btn('removePhoto', 'trash', `${t('action.delete')} ${i + 1}`, { value: i, small: true })).join('')}</div>`, { open: false, id: 'photos' })
      + section(t('photo.mode.background'), 'railBackgrounds', `${select('cat.bg', groups.map((g) => [g.id, `${named2(g)} (${g.items.length})`]), group.id)}<div class="ins-style-grid">${group.items.map((x) => tile('collageBg', x.id, named(x), thumb('background', x.id), c.background.id === x.id)).join('')}</div>`);
  }
  cellAt(event) {
    const rect = this.$('.ph-view').getBoundingClientRect();
    const main = this.$('.ph-main');
    const [x, y] = [((event.clientX - rect.left) / rect.width) * main.width, ((event.clientY - rect.top) / rect.height) * main.height];
    return (this.cells ?? []).findIndex((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
  }
  pressCollage(event) {
    const i = this.cellAt(event);
    const item = this.collage.items[i];
    if (!item) return;
    const from = { ...item };
    const cell = this.cells[i];
    const css = this.$('.ph-main').width / this.$('.ph-view').clientWidth;
    const { width, height } = item.canvas;
    const k = Math.max(cell.w / width, cell.h / height) * item.zoom;
    const [roomX, roomY] = [(width * k - cell.w) / 2, (height * k - cell.h) / 2];
    pointerDrag(event, { cursor: 'move', move: (dx, dy) => {
      item.dx = roomX > 0.5 ? clamp(from.dx - (dx * css) / roomX, -1, 1) : 0;
      item.dy = roomY > 0.5 ? clamp(from.dy - (dy * css) / roomY, -1, 1) : 0;
      this.paint();
    }, end: (ev, moved) => {
      const to = moved ? this.cellAt(ev) : i;
      if (to >= 0 && to !== i && this.collage.items[to]) { const list = this.collage.items; Object.assign(item, { dx: from.dx, dy: from.dy }); [list[i], list[to]] = [list[to], list[i]]; this.paint(); }
    } });
  }
}

const named2 = (g) => (g.en ? named(g) : t(`library.bg.${g.id}`));
const alphaOf = (canvas) => { const { data } = context(canvas).getImageData(0, 0, canvas.width, canvas.height); const out = new Uint8ClampedArray(canvas.width * canvas.height); for (let p = 0; p < out.length; p += 1) out[p] = data[p * 4 + 3]; return out; };
/** A canvas with the picture, made smaller when it has more than `most` pixels. */
function limited(image, most) {
  const [w, h] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  const k = Math.min(1, Math.sqrt(most / (w * h)));
  return copyOf(image, w * k, h * k);
}
/** Draws the picture turned by a few degrees and enlarged just enough to leave no empty corner. */
function straighten(ctx, picture, angle) {
  const { width: w, height: h } = picture;
  const a = (Math.abs(angle) * Math.PI) / 180;
  const k = Math.max((w * Math.cos(a) + h * Math.sin(a)) / w, (w * Math.sin(a) + h * Math.cos(a)) / h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.scale(k, k);
  ctx.drawImage(picture, -w / 2, -h / 2, w, h);
  ctx.restore();
}
