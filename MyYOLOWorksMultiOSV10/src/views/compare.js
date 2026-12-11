// The Compare view: two models on the same picture, side by side (model A is the current model,
// model B is chosen here): what each found, how long it took, and which objects only one of them
// found (matched by class and overlap).
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import { drawResult } from '../yolo/draw.js';
import { YoloEngine } from '../yolo/engine.js';
import { iou } from '../yolo/postprocess.js';
import { loadBitmap, refName, sampleImageRefs } from '../yolo/source.js';
import { actButton, emptyState, menuButton, metricCards, ms, viewBar } from './common.js';
import { PictureCanvas } from './picture.js';

export class CompareView {
  constructor(app) {
    this.app = app;
    this.bitmap = null;
    this.name = '';
    this.outA = null;
    this.outB = null;
    this.engineB = new YoloEngine();
    this.keyB = null;
    this.busy = false;
  }

  mount(host) {
    this.host = host;
    if (this.stale && this.bitmap) { this.stale = false; this.outA = null; this.outB = null; if (this.rerun) setTimeout(() => this.run(), 0); }
    this.rerun = false;
    const choices = this.app.modelChoices();
    this.keyB ??= this.app.settings().compareModel ? choices.find((c) => c.key === this.app.modelKey(this.app.settings().compareModel))?.key ?? null : null;
    this.keyB ??= choices.find((c) => c.key !== this.app.currentModelKey() && c.task === this.app.engine()?.model?.task)?.key ?? choices[0]?.key ?? null;
    host.innerHTML = `${this.barHtml()}<div class="compare-stage"><div class="compare-side"><div class="compare-head" data-head="a"></div><div class="view-stage" data-stage="a"></div></div><div class="compare-side"><div class="compare-head" data-head="b"></div><div class="view-stage" data-stage="b"></div></div></div><div class="view-foot compare-foot" data-foot></div>`;
    this.canvasA = new PictureCanvas(host.querySelector('[data-stage="a"]'), (ctx) => this.paint(ctx, this.outA), { pointer: (p) => this.app.pointerAt(p) });
    this.canvasB = new PictureCanvas(host.querySelector('[data-stage="b"]'), (ctx) => this.paint(ctx, this.outB), { pointer: (p) => this.app.pointerAt(p) });
    this.applyFit();
    if (this.bitmap) { this.canvasA.setSize(this.bitmap.width, this.bitmap.height); this.canvasB.setSize(this.bitmap.width, this.bitmap.height); }
    this.renderHeads();
    if (this.bitmap) return;
    const ref = this.app.currentPictureRef();
    if (ref) { this.show(ref).catch((error) => this.app.error('error.picture', error)); return; }
    host.querySelector('[data-stage="a"]').insertAdjacentHTML('beforeend', emptyState('compare', t('compare.emptyTitle'), t('compare.emptyText')));
  }

  unmount() {
    this.canvasA?.destroy();
    this.canvasB?.destroy();
    this.host = null;
    // Model B is only needed here: leaving the view gives its memory back.
    if (!this.busy) this.engineB.dispose();
  }

  barHtml() {
    const choices = this.app.modelChoices();
    return viewBar([
      menuButton('samplesMenu', 'picture', t('image.samplesMenu'), { tip: t('image.samplesMenuTip') }),
      `<label class="inline-select" title="${escapeHtml(t('compare.modelBTip'))}"><span>${escapeHtml(t('compare.modelB'))}</span><select data-compare-model data-icon="model">${choices.map((c) => `<option value="${escapeHtml(c.key)}" ${c.key === this.keyB ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}</select></label>`,
    ], `<span class="view-note">${escapeHtml(this.name)}</span>`);
  }

  renderHeads() {
    if (!this.host) return;
    const head = (out, label) => `<b>${escapeHtml(label)}</b>${out ? `<span>${escapeHtml(t('compare.found', { n: out.result.detections?.length ?? 0 }))} · ${ms(out.timing.total)}</span>` : ''}`;
    this.host.querySelector('[data-head="a"]').innerHTML = head(this.outA, `A · ${this.app.engine()?.name ?? t('model.none')}`);
    this.host.querySelector('[data-head="b"]').innerHTML = head(this.outB, `B · ${this.app.modelChoices().find((c) => c.key === this.keyB)?.label ?? '—'}`);
    const foot = this.host.querySelector('[data-foot]');
    if (!this.outA || !this.outB) { foot.innerHTML = ''; return; }
    if (this.outA.result.task === 'classify' || this.outB.result.task === 'classify') {
      const a = this.outA.result.top?.[0];
      const b = this.outB.result.top?.[0];
      foot.innerHTML = metricCards([['A top-1', a ? `${a.name} ${a.score.toFixed(2)}` : '—'], ['B top-1', b ? `${b.name} ${b.score.toFixed(2)}` : '—'], [t('compare.speedA'), ms(this.outA.timing.total)], [t('compare.speedB'), ms(this.outB.timing.total)]]);
      return;
    }
    const m = this.match();
    foot.innerHTML = metricCards([[t('compare.both'), m.both], [t('compare.onlyA'), m.onlyA], [t('compare.onlyB'), m.onlyB], [t('compare.meanIou'), m.meanIou.toFixed(3)], [t('compare.speedA'), ms(this.outA.timing.total)], [t('compare.speedB'), ms(this.outB.timing.total)]]);
  }

  /** Objects matched across the two results: same class, IoU ≥ 0.5, best overlap first. */
  match() {
    const a = this.outA.result.detections;
    const b = this.outB.result.detections;
    const pairs = [];
    a.forEach((da, i) => b.forEach((db, j) => { if (da.name === db.name) { const v = iou(da.box, db.box); if (v >= 0.5) pairs.push([v, i, j]); } }));
    pairs.sort((x, y) => y[0] - x[0]);
    const usedA = new Set();
    const usedB = new Set();
    let sum = 0;
    for (const [v, i, j] of pairs) { if (usedA.has(i) || usedB.has(j)) continue; usedA.add(i); usedB.add(j); sum += v; }
    return { both: usedA.size, onlyA: a.length - usedA.size, onlyB: b.length - usedB.size, meanIou: usedA.size ? sum / usedA.size : 0 };
  }

  paint(ctx, out) {
    if (!this.bitmap) return;
    ctx.drawImage(this.bitmap, 0, 0);
    if (out) {
      drawResult(ctx, out.result, out.geometry, this.app.drawOptions());
      if (out.result.task === 'classify') this.app.drawTopClasses(ctx, out.result, this.bitmap.width, this.bitmap.height);
    }
  }

  async show(ref) {
    this.bitmap = await loadBitmap(ref);
    this.name = refName(ref);
    this.outA = null;
    this.outB = null;
    this.host?.querySelector('.empty-state')?.remove();
    this.canvasA?.setSize(this.bitmap.width, this.bitmap.height);
    this.canvasB?.setSize(this.bitmap.width, this.bitmap.height);
    const bar = this.host?.querySelector('.view-bar');
    if (bar) bar.outerHTML = this.barHtml();
    // Opening never runs the models: the Run button does.
    this.outA = null;
    this.outB = null;
    this.canvasA?.redraw();
    this.canvasB?.redraw();
    this.renderHeads();
  }

  async run() {
    if (!this.bitmap || this.busy) return;
    const engineA = await this.app.ensureModel();
    if (!engineA) return;
    const choice = this.app.modelChoices().find((c) => c.key === this.keyB);
    if (!choice) { this.app.notify('info', t('compare.chooseB')); return; }
    this.busy = true;
    this.app.busy(true);
    try {
      if (this.engineB.name !== choice.label || !this.engineB.loaded || this.engineB.backend !== this.app.settings().backend) {
        await this.app.loadInto(this.engineB, choice.ref, choice.label);
      }
      const options = this.app.predictOptions();
      this.outA = await engineA.predict(this.bitmap, options);
      this.outB = await this.engineB.predict(this.bitmap, { ...options, classes: null });
      this.canvasA?.redraw();
      this.canvasB?.redraw();
      this.renderHeads();
      this.app.setCurrent({ name: this.name, ...this.outA, size: [this.bitmap.width, this.bitmap.height], model: engineA.model, engineName: engineA.name, backend: engineA.backend });
    } catch (error) {
      this.app.error('error.inference', error);
    } finally {
      this.busy = false;
      this.app.busy(false);
      // Left while it ran: let model B go now.
      if (!this.host) this.engineB.dispose();
    }
  }

  change(target) {
    if (!('compareModel' in target.dataset)) return false;
    this.keyB = target.value;
    const choice = this.app.modelChoices().find((c) => c.key === this.keyB);
    if (choice) this.app.update({ compareModel: choice.ref.store }, { quiet: true });
    // Model B is loaded by the Run button, not by picking it.
    this.outB = null;
    this.canvasB?.redraw();
    this.renderHeads();
    return true;
  }

  async act(act, el) {
    if (act === 'open') { const [ref] = await this.app.pickImages({ multiple: false }); if (ref) await this.show(ref); }
    else if (act === 'sample') await this.show(sampleImageRefs().find((s) => s.name === el.dataset.value));
    else if (act === 'run') await this.run();
    else if (act === 'samplesMenu') this.app.dropMenu(el, { icon: 'picture', title: t('image.samplesMenu') }, sampleImageRefs().map((s) => ({ id: s.name, label: s.name, icon: 'picture', checked: this.name === s.name, run: () => this.show(s) })));
  }

  // While the view is not shown nothing runs (that would load model B for nothing): it runs again
  // when the view is opened.
  settingsChanged(keys) {
    const rerun = keys.some((k) => ['conf', 'iou', 'maxDet', 'agnostic'].includes(k)) && this.bitmap && this.hasResult() && this.app.settings().autoRun;
    if (rerun && !this.host) { this.stale = true; this.rerun = true; }
    else if (rerun) this.run();
    else { this.canvasA?.redraw(); this.canvasB?.redraw(); }
  }

  /** A new model never runs by itself (only the Run button does): the results of the old one go. */
  modelChanged() {
    if (this.bitmap && !this.host) { this.stale = true; return; }
    this.clearResult();
  }

  hasResult() { return Boolean(this.outA || this.outB); }

  /** Back to before the run: both pictures without results. */
  clearResult() {
    if (!this.outA && !this.outB) return;
    this.outA = null;
    this.outB = null;
    this.canvasA?.redraw();
    this.canvasB?.redraw();
    this.renderHeads();
    this.app.setCurrent(null);
  }
  drop(refs) { if (refs[0]) this.show(refs[0]); }

  /** Zoom and fit act on both sides alike (Settings: pictureFit, as in Picture). */
  zoom(percent) { this.canvasA?.setZoom(percent); this.canvasB?.setZoom(percent); }
  zoomPercent() { return this.canvasA?.percent() ?? 100; }
  get fitKey() { return 'pictureFit'; }
  applyFit() { for (const c of [this.canvasA, this.canvasB]) c?.setFit(this.app.settings().pictureFit); }
}
