// The Batch view: many pictures through the model at once — files, a folder, or the samples.
// Each picture gets a thumbnail with its result drawn and its object count; the whole batch can be
// exported as JSON, CSV, COCO or a ZIP of YOLO label files. A click opens a picture in the Image view.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { later, t } from '../i18n.js';
import { drawResult } from '../yolo/draw.js';
import { resultRecord, toCoco, toCsv, toJson, toYoloLabels } from '../yolo/formats.js';
import { loadBitmap, refName, sampleImageRefs, stripExtension } from '../yolo/source.js';
import { zipStore } from '../ui/zip.js';
import { actButton, emptyState, menuButton, metricCards, ms, nextFrame, viewBar } from './common.js';

const THUMB = 220;
/** What a finished picture's tile says: its best class (classification) or how many objects. */
const metaText = (rec) => (rec.top5 ? `${rec.top5[0]?.name ?? ''} ${(rec.top5[0]?.confidence ?? 0).toFixed(2)}` : t('batch.objectsN', { n: rec.objects.length }));

export class BatchView {
  constructor(app) {
    this.app = app;
    this.items = []; // { ref, name, status: 'wait' | 'run' | 'done' | 'error', record, thumb, error }
    this.running = false;
    this.stopping = false;
  }

  mount(host) {
    this.host = host;
    this.render();
  }

  unmount() { this.host = null; }

  barHtml() {
    const done = this.items.filter((i) => i.status === 'done').length;
    return viewBar([
      // Run, Stop and export are on the toolbar; adding pictures is one list.
      menuButton('addMenu', 'fileNew', t('batch.addMenu'), { disabled: this.running, tip: t('batch.addMenuTip') })
        + actButton('clear', 'trash', t('batch.clear'), { disabled: !this.items.length || this.running, labeled: false }),
    ], `<span class="view-note">${escapeHtml(t('batch.count', { done, total: this.items.length }))}</span>`);
  }

  summaryHtml() {
    const done = this.items.filter((i) => i.status === 'done');
    if (!done.length) return '';
    const objects = done.reduce((s, i) => s + (i.record.objects?.length ?? 0), 0);
    const times = done.map((i) => i.output?.timing?.total ?? 0);
    const mean = times.reduce((s, v) => s + v, 0) / times.length;
    const classes = {};
    for (const i of done) for (const d of i.record.objects ?? []) classes[d.name] = (classes[d.name] ?? 0) + 1;
    for (const i of done) if (i.record.top5?.[0]) classes[i.record.top5[0].name] = (classes[i.record.top5[0].name] ?? 0) + 1;
    const top = Object.entries(classes).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(' · ');
    return `${metricCards([[t('batch.pictures'), done.length], [t('batch.objects'), objects], [t('batch.meanTime'), ms(mean)], [t('batch.errors'), this.items.filter((i) => i.status === 'error').length]])}<div class="batch-classes">${escapeHtml(top)}</div>`;
  }

  render() {
    if (!this.host) return;
    const grid = this.items.length ? `<div class="batch-grid">${this.items.map((item, index) => `
      <button type="button" class="batch-item ${item.status}" data-act="openItem" data-value="${index}" title="${escapeHtml(item.error ? `${item.name}: ${item.error}` : item.name)}">
        <span class="batch-thumb">${item.thumb ? `<img src="${item.thumb}" alt="" />` : icon(item.status === 'error' ? 'error' : 'picture', 'icon big')}</span>
        <span class="batch-name">${escapeHtml(item.name)}</span>
        <span class="batch-meta">${item.status === 'done' ? escapeHtml(metaText(item.record)) : escapeHtml(t(`batch.status.${item.status}`))}</span>
      </button>`).join('')}</div>` : emptyState('batch', t('batch.emptyTitle'), t('batch.emptyText'), actButton('addFiles', 'fileNew', t('batch.addFiles'), { primary: true }) + actButton('addSamples', 'picture', t('batch.addSamples')));
    this.host.innerHTML = `${this.barHtml()}<div class="view-scroll">${this.summaryHtml()}${grid}</div>`;
  }

  updateItem(index) {
    const el = this.host?.querySelector(`.batch-item[data-value="${index}"]`);
    if (!el) return;
    const item = this.items[index];
    el.className = `batch-item ${item.status}`;
    el.querySelector('.batch-thumb').innerHTML = item.thumb ? `<img src="${item.thumb}" alt="" />` : icon(item.status === 'error' ? 'error' : 'picture', 'icon big');
    el.querySelector('.batch-meta').textContent = item.status === 'done' ? (metaText(item.record)) : t(`batch.status.${item.status}`);
    el.title = item.error ? `${item.name}: ${item.error}` : item.name;
    const bar = this.host.querySelector('.view-bar');
    if (bar) bar.outerHTML = this.barHtml();
  }

  add(refs) {
    const known = new Set(this.items.map((i) => i.name + (i.ref.path ?? '')));
    for (const ref of refs) {
      const name = refName(ref);
      if (known.has(name + (ref.path ?? ''))) continue;
      this.items.push({ ref, name, status: 'wait', record: null, thumb: null });
    }
    this.render();
  }

  async run() {
    const engine = await this.app.ensureModel();
    if (!engine || this.running) return;
    this.running = true;
    this.stopping = false;
    this.render();
    const started = performance.now();
    let count = 0;
    for (let index = 0; index < this.items.length && !this.stopping; index += 1) {
      const item = this.items[index];
      if (item.status === 'done') continue;
      item.status = 'run';
      this.updateItem(index);
      try {
        const bitmap = await loadBitmap(item.ref);
        const out = await engine.predict(bitmap, this.app.predictOptions());
        item.record = resultRecord(item.name, out.result, out.geometry, out.timing, engine.name);
        item.output = out;
        item.thumb = this.thumbnail(bitmap, out);
        item.status = 'done';
        bitmap.close?.();
        count += 1;
      } catch (error) {
        item.status = 'error';
        item.error = error?.message ?? String(error);
        this.app.log(`${item.name}: ${item.error}`, 'error');
      }
      this.updateItem(index);
      this.app.progressStatus(t('batch.progress', { n: index + 1, total: this.items.length }));
      await nextFrame();
    }
    this.running = false;
    this.app.progressStatus('');
    this.app.log(later('log.batch', { n: count, s: ((performance.now() - started) / 1000).toFixed(1) }));
    this.render();
  }

  thumbnail(bitmap, out) {
    const s = THUMB / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * s));
    canvas.height = Math.max(1, Math.round(bitmap.height * s));
    const ctx = canvas.getContext('2d');
    ctx.scale(s, s);
    ctx.drawImage(bitmap, 0, 0);
    drawResult(ctx, out.result, out.geometry, { ...this.app.drawOptions(), labels: false, lineWidth: Math.max(2, 2 / s) });
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async exportAs(kind) {
    const records = this.items.filter((i) => i.status === 'done').map((i) => i.record);
    if (!records.length) return;
    if (kind === 'json') await this.app.saveText('batch.json', toJson(records), 'application/json');
    else if (kind === 'csv') await this.app.saveText('batch.csv', `﻿${toCsv(records)}`, 'text/csv');
    else if (kind === 'coco') await this.app.saveText('batch.coco.json', JSON.stringify(toCoco(records, this.app.engine()?.model?.names ?? []), null, 2), 'application/json');
    else if (kind === 'yolo') {
      const files = records.map((r) => ({ name: `labels/${stripExtension(r.name)}.txt`, data: toYoloLabels(r) }));
      const names = this.app.engine()?.model?.names ?? [];
      files.push({ name: 'classes.txt', data: `${names.join('\n')}\n` });
      await this.app.saveBytes('labels.zip', zipStore(files), 'application/zip');
    }
  }

  async act(act, el) {
    if (act === 'addFiles') this.add(await this.app.pickImages({ multiple: true }));
    else if (act === 'addFolder') this.add(await this.app.pickImageFolder());
    else if (act === 'addSamples') this.add(sampleImageRefs());
    else if (act === 'run') await this.run();
    else if (act === 'addMenu') this.app.dropMenu(el, { icon: 'fileNew', title: t('batch.addMenu') }, [
      { id: 'files', label: t('batch.addFiles'), icon: 'fileNew', run: () => this.act('addFiles') },
      { id: 'folder', label: t('batch.addFolder'), icon: 'folderOpen', run: () => this.act('addFolder') },
      { id: 'samples', label: t('batch.addSamples'), icon: 'picture', run: () => this.act('addSamples') },
    ]);
    else if (act === 'stop') { this.stopping = true; }
    else if (act === 'clear') { this.items = []; this.render(); }
    else if (act === 'exportMenu') this.app.exportMenu(el, (kind) => this.exportAs(kind), { png: false });
    else if (act === 'openItem') {
      const item = this.items[Number(el.dataset.value)];
      if (item) this.app.openPicture(item.ref);
    }
  }

  settingsChanged() {}
  modelChanged() {
    for (const item of this.items) { item.status = 'wait'; item.record = null; item.thumb = null; }
    this.render();
  }

  /** Files dropped on the view. */
  drop(refs) { this.add(refs); }

  // The toolbar's Stop and Export act here.
  canStop() { return this.running; }
  exportable() { return !this.running && this.items.some((i) => i.status === 'done'); }
  exportFrom(anchorEl) { this.app.exportMenu(anchorEl, (kind) => this.exportAs(kind), { png: false }); }
}
