// The Dataset view: a YOLO dataset's pictures with their labels drawn (boxes, polygons, keypoints,
// rotated boxes, or the class folder), its classes and how many labels each has, per split. A picture
// opens in the Image view with its labels, so the model's result can be checked against them.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import { classColor } from '../yolo/draw.js';
import { parseLabels, taskFromLabels } from '../yolo/dataset.js';
import { loadBitmap, readText } from '../yolo/source.js';
import { barChart } from '../ui/charts.js';
import { actButton, emptyState, formRow, metricCards, nextFrame, selectInput, viewBar } from './common.js';

const THUMB = 200;

export class DatasetView {
  constructor(app) {
    this.app = app;
    this.dataset = null;
    this.split = 'train';
    this.items = [];
    this.counts = null;
    this.loading = 0;
  }

  mount(host) {
    this.host = host;
    this.render();
    if (!this.dataset) this.load(this.app.settings().validateDataset);
  }

  unmount() { this.host = null; }

  render() {
    if (!this.host) return;
    const s = this.app.settings();
    const choices = this.app.datasetChoices();
    const ds = this.dataset;
    const bar = viewBar([
      `<span class="inline-form">${formRow('dataset', t('dataset.choose'), selectInput('datasetPick', choices.map((d) => [d.id, d.label]), ds?.id ?? s.validateDataset, { glyph: 'dataset' }))}</span>`,
      `<span class="segmented" role="tablist">${['train', 'val', 'test'].map((sp) => `<button type="button" class="${this.split === sp ? 'on' : ''}" data-act="split" data-value="${sp}" ${ds && !ds.images(sp).length ? 'disabled' : ''}>${sp}</button>`).join('')}</span>`,
      actButton('openDataset', 'folderOpen', t('dataset.open')) + actButton('validateIt', 'validate', t('dataset.validate'), { disabled: !ds }) + actButton('trainIt', 'train', t('dataset.train'), { disabled: !ds || !this.app.desktop }),
    ]);
    let body;
    if (!ds) body = emptyState('dataset', t('dataset.emptyTitle'), t('dataset.emptyText'));
    else {
      const counts = this.counts ?? {};
      const names = ds.names;
      const classes = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([cls, value]) => ({ label: names[cls] ?? cls, value, color: classColor(Number(cls)) }));
      body = `${metricCards([[t('dataset.task'), t(`task.${this.task}`)], [t('dataset.classes'), names.length], [t('dataset.pictures'), this.items.length], [t('dataset.labels'), Object.values(counts).reduce((a, b) => a + b, 0)]])}
        <div class="result-columns"><div class="batch-grid">${this.items.map((item, i) => `<button type="button" class="batch-item done" data-act="openItem" data-value="${i}" title="${escapeHtml(item.rel)}"><span class="batch-thumb">${item.thumb ? `<img src="${item.thumb}" alt="" />` : ''}</span><span class="batch-name">${escapeHtml(item.rel.split('/').pop())}</span><span class="batch-meta">${escapeHtml(item.meta ?? '')}</span></button>`).join('')}</div>
        <div><h4>${escapeHtml(t('dataset.perClass'))}</h4>${classes.length ? barChart(classes, { labelWidth: 130 }) : ''}</div></div>`;
    }
    this.host.innerHTML = `${bar}<div class="view-scroll">${body}</div>`;
  }

  async load(id) {
    const ticket = ++this.loading;
    try {
      const ds = await this.app.openDataset(id);
      if (ticket !== this.loading) return;
      this.dataset = ds;
      if (!ds.images(this.split).length) this.split = ['train', 'val', 'test'].find((sp) => ds.images(sp).length) ?? 'train';
      await this.fill(ticket);
    } catch (error) {
      this.app.error('error.dataset', error);
    }
  }

  async fill(ticket = ++this.loading) {
    const ds = this.dataset;
    const images = ds.images(this.split).slice(0, 400);
    const first = images.map((im) => ds.labelOf(im.rel)).find(Boolean);
    this.task = ds.yaml.task || (first ? taskFromLabels(await readText(first), ds.yaml.kptShape) : 'classify');
    this.items = images.map((im) => ({ ...im, thumb: null }));
    this.counts = {};
    this.render();
    for (let i = 0; i < this.items.length; i += 1) {
      if (ticket !== this.loading || !this.host) return;
      const item = this.items[i];
      try {
        const bitmap = await loadBitmap(item.ref);
        let labels = [];
        if (this.task === 'classify') {
          const cls = ds.classOf(item.rel);
          this.counts[cls] = (this.counts[cls] ?? 0) + 1;
          item.meta = ds.names[cls] ?? '';
        } else {
          const ref = ds.labelOf(item.rel);
          labels = ref ? parseLabels(await readText(ref), this.task, bitmap.width, bitmap.height, ds.names, ds.yaml.kptShape) : [];
          for (const l of labels) this.counts[l.cls] = (this.counts[l.cls] ?? 0) + 1;
          item.meta = t('batch.objectsN', { n: labels.length });
        }
        item.labels = labels;
        item.thumb = this.thumbnail(bitmap, labels);
        bitmap.close?.();
      } catch (error) {
        item.meta = error?.message ?? String(error);
      }
      if (i % 4 === 3 || i === this.items.length - 1) { this.render(); await nextFrame(); }
    }
  }

  thumbnail(bitmap, labels) {
    const s = THUMB / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * s));
    canvas.height = Math.max(1, Math.round(bitmap.height * s));
    const ctx = canvas.getContext('2d');
    ctx.scale(s, s);
    ctx.drawImage(bitmap, 0, 0);
    this.app.drawTruth(ctx, labels, bitmap.width, bitmap.height, { solid: true });
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async act(act, el) {
    if (act === 'split') { this.split = el.dataset.value; await this.fill(); }
    else if (act === 'openDataset') {
      const ds = await this.app.pickDataset();
      if (ds) { this.dataset = ds; this.split = ['train', 'val', 'test'].find((sp) => ds.images(sp).length) ?? 'train'; await this.fill(); }
    } else if (act === 'openItem') {
      const item = this.items[Number(el.dataset.value)];
      if (item) this.app.openPicture(item.ref, { truth: item.labels ?? [] });
    } else if (act === 'validateIt') {
      this.app.update({ validateDataset: this.dataset.id, validateSplit: this.split === 'test' ? 'test' : 'val' });
      this.app.showView('validate');
    } else if (act === 'trainIt') {
      this.app.update({ trainDataset: this.dataset.id });
      this.app.showView('train');
    }
  }

  change(target) {
    if (target.dataset.setting === 'datasetPick') { this.load(target.value); return true; }
    return false;
  }

  settingsChanged() {}
  modelChanged() {}
}

