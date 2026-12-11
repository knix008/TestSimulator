// The Image view: one picture through the model. Open a file, a sample, paste or drop a picture;
// the result is drawn over it (boxes, masks, keypoints, rotated boxes, or the top-5 classes) and
// listed in the right panel. The result can be saved as a picture, JSON, CSV, YOLO labels or COCO.
import { escapeHtml } from '../ui/dom.js';
import { later, t } from '../i18n.js';
import { drawResult } from '../yolo/draw.js';
import { resultRecord, toCoco, toCsv, toJson, toYoloLabels } from '../yolo/formats.js';
import { loadBitmap, refName, sampleImageRefs, stripExtension } from '../yolo/source.js';
import { actButton, emptyState, menuButton, viewBar } from './common.js';
import { PictureCanvas } from './picture.js';

export class ImageView {
  constructor(app) {
    this.app = app;
    this.bitmap = null;
    this.name = '';
    this.ref = null;
    this.output = null; // { result, geometry, timing }
    this.truth = null; // labels drawn with the result (pictures from a dataset)
    this.highlight = -1;
    this.busy = false;
  }

  mount(host) {
    this.host = host;
    host.innerHTML = `${this.barHtml()}<div class="view-stage" data-stage></div>`;
    this.stage = host.querySelector('[data-stage]');
    this.canvas = new PictureCanvas(this.stage, (ctx) => this.paint(ctx), {
      zoomChanged: (p) => this.app.zoomChanged(p),
      pointer: (p) => this.app.pointerAt(p),
    });
    this.canvas.setFit(this.app.settings().pictureFit);
    this.renderEmpty();
    if (this.bitmap) this.canvas.setSize(this.bitmap.width, this.bitmap.height);
  }

  unmount() {
    this.canvas?.destroy();
    this.canvas = null;
    this.host = null;
  }

  barHtml() {
    // Opening, Run, Before the run, export and fit are on the toolbar: the bar keeps the sample pictures.
    return viewBar([
      menuButton('samplesMenu', 'picture', t('image.samplesMenu'), { tip: t('image.samplesMenuTip') }),
    ], `<span class="view-note" data-note>${escapeHtml(this.name)}</span>`);
  }

  refreshBar() {
    const bar = this.host?.querySelector('.view-bar');
    if (bar) bar.outerHTML = this.barHtml();
  }

  renderEmpty() {
    this.stage.querySelector('.empty-state')?.remove();
    if (this.bitmap) return;
    this.stage.insertAdjacentHTML('beforeend', emptyState('picture', t('image.emptyTitle'), t('image.emptyText'), actButton('open', 'folderOpen', t('image.open'), { primary: true }) + actButton('sample', 'picture', t('image.trySample'), { value: 'bus.jpg' })));
  }

  paint(ctx) {
    if (!this.bitmap) return;
    ctx.drawImage(this.bitmap, 0, 0);
    if (this.truth && this.app.settings().showTruth) this.app.drawTruth(ctx, this.truth, this.bitmap.width, this.bitmap.height);
    if (this.output) drawResult(ctx, this.output.result, this.output.geometry, { ...this.app.drawOptions(), highlight: this.highlight }, {});
    if (this.output?.result?.task === 'classify') this.app.drawTopClasses(ctx, this.output.result, this.bitmap.width, this.bitmap.height);
  }

  /** Shows a picture: a ref (source.js), or a bitmap with its name. */
  async show(ref, { truth = null, bitmap = null, run = null } = {}) {
    try {
      this.bitmap = bitmap ?? await loadBitmap(ref);
      this.ref = ref;
      this.name = ref ? refName(ref) : 'picture';
      this.output = null;
      this.truth = truth;
      this.highlight = -1;
      this.app.setCurrent(null);
      if (this.canvas) {
        this.canvas.setSize(this.bitmap.width, this.bitmap.height);
        this.renderEmpty();
      }
      this.refreshBar();
      this.app.log(later('log.picture', { name: this.name, w: this.bitmap.width, h: this.bitmap.height }));
      // Opening never runs the model: the Run button does (a demo asks for its run).
      if (run) await this.run();
    } catch (error) {
      this.app.error('error.picture', error);
    }
  }

  async run() {
    if (!this.bitmap) return;
    // A run asked for during another (a new picture, a new model) follows it, so the result shown
    // is always the latest picture's with the latest model.
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    this.again = false;
    const engine = await this.app.ensureModel();
    if (!engine) { this.busy = false; return; }
    this.app.busy(true);
    try {
      const bitmap = this.bitmap;
      const output = await engine.predict(bitmap, this.app.predictOptions());
      if (bitmap !== this.bitmap) this.again = true;
      else {
        this.output = output;
        this.app.setCurrent({ name: this.name, ...this.output, size: [this.bitmap.width, this.bitmap.height], model: engine.model, engineName: engine.name, backend: engine.backend });
        this.canvas?.redraw();
        this.refreshBar();
      }
    } catch (error) {
      this.app.error('error.inference', error);
    } finally {
      this.busy = false;
      this.app.busy(false);
    }
    if (this.again) { this.again = false; await this.run(); }
  }

  /** The settings changed (thresholds, what is drawn): runs again or redraws. */
  settingsChanged(keys) {
    if (keys.some((k) => ['conf', 'iou', 'maxDet', 'agnostic', 'classFilter'].includes(k)) && this.output && this.app.settings().autoRun) this.run();
    else this.canvas?.redraw();
  }

  /** A new model never runs by itself (only the Run button does): the old model's result is taken away. */
  modelChanged() { this.clearResult(); }

  hasResult() { return Boolean(this.output); }

  /** Back to before the run: the picture as it is, without the result. */
  clearResult() {
    if (!this.output) return;
    this.output = null;
    this.highlight = -1;
    this.app.setCurrent(null);
    this.canvas?.redraw();
    this.refreshBar();
  }

  setHighlight(index) {
    this.highlight = index;
    this.canvas?.redraw();
  }

  record() {
    const engine = this.app.engine();
    return resultRecord(this.name, this.output.result, this.output.geometry, this.output.timing, engine?.name ?? null);
  }

  async exportAs(kind) {
    if (!this.output) return;
    const base = stripExtension(this.name) || 'result';
    const rec = this.record();
    if (kind === 'json') return this.app.saveText(`${base}.json`, toJson([rec]), 'application/json');
    if (kind === 'csv') return this.app.saveText(`${base}.csv`, `﻿${toCsv([rec])}`, 'text/csv');
    if (kind === 'yolo') return this.app.saveText(`${base}.txt`, toYoloLabels(rec), 'text/plain');
    if (kind === 'coco') return this.app.saveText(`${base}.coco.json`, JSON.stringify(toCoco([rec], this.app.engine()?.model?.names ?? []), null, 2), 'application/json');
    if (kind === 'png') return this.app.saveCanvas(`${base}-result.png`, this.canvas.snapshot());
    return undefined;
  }

  async act(act, el) {
    if (act === 'open') {
      const [ref] = await this.app.pickImages({ multiple: false });
      if (ref) await this.show(ref);
    } else if (act === 'sample') {
      const ref = sampleImageRefs().find((s) => s.name === el.dataset.value) ?? sampleImageRefs()[0];
      await this.show(ref);
    } else if (act === 'samplesMenu') {
      this.app.dropMenu(el, { icon: 'picture', title: t('image.samplesMenu') }, sampleImageRefs().map((s) => ({ id: s.name, label: s.name, icon: 'picture', checked: this.name === s.name, run: () => this.show(s) })));
    } else if (act === 'paste') {
      await this.pasteImage();
    } else if (act === 'run') {
      await this.run();
    } else if (act === 'saveImage') {
      await this.exportAs('png');
    } else if (act === 'exportMenu') {
      this.app.exportMenu(el, (kind) => this.exportAs(kind));
    }
  }

  async pasteImage() {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((ty) => ty.startsWith('image/'));
        if (!type) continue;
        const blob = await item.getType(type);
        return this.show({ kind: 'file', file: new File([blob], `clipboard.${type.split('/')[1]}`, { type }) });
      }
      this.app.notify('info', t('image.noClipboard'));
    } catch (error) {
      this.app.notify('info', t('image.noClipboard'));
    }
    return undefined;
  }

  zoom(percent) { this.canvas?.setZoom(percent); }
  zoomPercent() { return this.canvas?.percent() ?? 100; }

  /** The toolbar's fit button (Settings: pictureFit): the picture shown that way again. */
  get fitKey() { return 'pictureFit'; }
  applyFit() { this.canvas?.setFit(this.app.settings().pictureFit); }
}
