// The Validate view: the model measured on a dataset's labelled pictures, the way Ultralytics does it
// (conf 0.001, IoU 0.7, ten IoU thresholds 0.50–0.95, 101-point AP): precision, recall, mAP50,
// mAP50-95 (and the mask / pose numbers), per class, with the precision–recall and F1 curves and the
// confusion matrix; classification gives top-1 / top-5. The desktop program can also let Ultralytics
// itself (Python) validate the same model, for comparison.
import { escapeHtml } from '../ui/dom.js';
import { later, t } from '../i18n.js';
import { classColor } from '../yolo/draw.js';
import { maskValueAtInput } from '../yolo/postprocess.js';
import { parseLabels, rasterizePolygon, taskFromLabels } from '../yolo/dataset.js';
import { maskIou, oks, Validator } from '../yolo/metrics.js';
import { loadBitmap, readText } from '../yolo/source.js';
import { confusionChart, lineChart } from '../ui/charts.js';
import { actButton, emptyState, f3, formRow, metricCards, ms, nextFrame, pct, selectInput, table, viewBar } from './common.js';

const MASK_SIDE = 160;

/** A prediction's mask on a small grid over the picture (scale s), for mask IoU. */
function predMaskGrid(mask, geometry, s, w, h) {
  const out = new Uint8Array(w * h);
  const { r, left, top } = geometry;
  for (let y = 0; y < h; y += 1) {
    const py = (y + 0.5) / s;
    for (let x = 0; x < w; x += 1) {
      const px = (x + 0.5) / s;
      if (maskValueAtInput(mask, px * r + left - 0.5, py * r + top - 0.5) > 0.5) out[y * w + x] = 1;
    }
  }
  return out;
}

const sameName = (a, b) => String(a).toLowerCase().replace(/[_\s-]+/g, ' ') === String(b).toLowerCase().replace(/[_\s-]+/g, ' ');

export class ValidateView {
  constructor(app) {
    this.app = app;
    this.summary = null;
    this.running = false;
    this.stopping = false;
    this.python = null; // metrics from Ultralytics (desktop)
    this.dataset = null;
    this.detail = 'curves';
  }

  mount(host) {
    this.host = host;
    this.render();
  }

  unmount() { this.host = null; }

  formHtml() {
    const s = this.app.settings();
    const datasets = this.app.datasetChoices();
    const engines = [['onnx', t('validate.engineOnnx')], ...(this.app.desktop ? [['python', t('validate.enginePython')]] : [])];
    return `<div class="form-strip">
      ${formRow('dataset', t('validate.dataset'), selectInput('validateDataset', datasets.map((d) => [d.id, d.label]), s.validateDataset, { glyph: 'dataset' }))}
      ${formRow('layers', t('validate.split'), selectInput('validateSplit', [['val', 'val'], ['train', 'train'], ['test', 'test']], s.validateSplit))}
      ${formRow('chip', t('validate.engine'), selectInput('validateEngine', engines, this.app.desktop ? s.validateEngine : 'onnx'))}
    </div>`;
  }

  barHtml() {
    return viewBar([
      this.running ? actButton('stop', 'stop', t('validate.stop'), { primary: true }) : actButton('run', 'play', t('validate.run'), { primary: true, tip: t('validate.runTip') }),
      actButton('openDataset', 'folderOpen', t('validate.openDataset'), { disabled: this.running, tip: t('validate.openDatasetTip') }),
      actButton('exportCsv', 'csvFile', t('validate.exportCsv'), { disabled: !this.summary || this.running }),
    ], `<span class="view-note" data-progress></span>`);
  }

  render() {
    if (!this.host) return;
    this.host.innerHTML = `${this.barHtml()}<div class="view-scroll">${this.formHtml()}<div data-results>${this.resultsHtml()}</div></div>`;
  }

  resultsHtml() {
    const sm = this.summary;
    const py = this.python;
    if (!sm && !py) return emptyState('validate', t('validate.emptyTitle'), t('validate.emptyText'));
    let html = '';
    if (py) html += `<h3 class="section-title">${escapeHtml(t('validate.pythonResult'))}</h3>${metricCards(Object.entries(py.metrics ?? {}).map(([k, v]) => [k.replace(/^metrics\//, ''), typeof v === 'number' ? f3(v) : String(v)]))}`;
    if (!sm) return html;
    if (sm.task === 'classify') {
      html += metricCards([[t('validate.images'), sm.images], ['top-1', pct(sm.top1)], ['top-5', pct(sm.top5)], [t('validate.speed'), ms(sm.speed)]]);
      html += `<div class="result-columns"><div>${confusionChart(sm.confusion, this.datasetNames, { title: t('validate.confusion'), trueLabel: t('validate.true'), predLabel: t('validate.predicted') })}</div><div>${table([
        { key: 'name', label: t('validate.picture') }, { key: 'truthName', label: t('validate.true') }, { key: 'predName', label: t('validate.predicted') }, { key: 'ok', label: '✓', fmt: (v) => (v ? '✓' : '✗') },
      ], sm.perImage.map((r) => ({ ...r, truthName: this.datasetNames[r.truth] ?? '', predName: this.datasetNames[r.pred] ?? t('validate.other') })), { rowAttr: (r, i) => `data-act="openImage" data-value="${i}"`, cls: 'clickable' })}</div></div>`;
      return html;
    }
    const b = sm.box;
    const cards = [[t('validate.images'), sm.images], [t('validate.instances'), sm.instances], ['P', f3(b.mp)], ['R', f3(b.mr)], ['mAP50', f3(b.map50)], ['mAP50-95', f3(b.map)]];
    if (sm.second) cards.push([`${this.secondLabel} mAP50`, f3(sm.second.map50)], [`${this.secondLabel} mAP50-95`, f3(sm.second.map)]);
    cards.push([t('validate.speed'), ms(sm.speed)]);
    html += metricCards(cards);
    const tabs = ['curves', 'confusion', 'classes', 'images'];
    html += `<div class="segmented detail-tabs" role="tablist">${tabs.map((k) => `<button type="button" role="tab" class="${this.detail === k ? 'on' : ''}" data-act="detail" data-value="${k}" aria-selected="${this.detail === k}">${escapeHtml(t(`validate.tab.${k}`))}</button>`).join('')}</div>`;
    if (this.detail === 'curves') {
      const c = b.curves;
      const step = 10;
      const idx = (arr) => arr.filter((_, i) => i % step === 0 || i === arr.length - 1);
      const top = b.classes.map((cls, k) => ({ cls, k, ap: b.ap[k][0] })).sort((x, y) => y.ap - x.ap).slice(0, 8);
      const pr = top.map(({ cls, k, ap }) => ({ name: `${this.datasetNames[cls] ?? cls} ${ap.toFixed(3)}`, color: classColor(cls), points: idx(c.x.map((x, i) => [x, c.pr[k][i]])) }));
      const meanPr = c.x.map((x, i) => [x, c.pr.reduce((s, row) => s + row[i], 0) / Math.max(1, c.pr.length)]);
      pr.push({ name: `${t('validate.allClasses')} ${b.map50.toFixed(3)}`, color: 'var(--accent)', width: 3, points: idx(meanPr) });
      const f1 = c.x.map((x, i) => [x, c.f1.reduce((s, row) => s + row[i], 0) / Math.max(1, c.f1.length)]);
      const p = c.x.map((x, i) => [x, c.precision.reduce((s, row) => s + row[i], 0) / Math.max(1, c.precision.length)]);
      const r = c.x.map((x, i) => [x, c.recall.reduce((s, row) => s + row[i], 0) / Math.max(1, c.recall.length)]);
      html += `<div class="chart-grid">
        <div><h4>${escapeHtml(t('validate.prCurve'))}</h4>${lineChart(pr, { xLabel: 'Recall', yLabel: 'Precision', xMin: 0, xMax: 1, yMin: 0, yMax: 1 })}</div>
        <div><h4>${escapeHtml(t('validate.confCurves'))}</h4>${lineChart([{ name: 'F1', color: '#00DFB7', points: idx(f1) }, { name: 'Precision', color: '#042AFF', points: idx(p) }, { name: 'Recall', color: '#FF6FDD', points: idx(r) }], { xLabel: 'Confidence', xMin: 0, xMax: 1, yMin: 0, yMax: 1 })}<p class="muted">${escapeHtml(t('validate.bestConf', { conf: b.bestConf.toFixed(3) }))}</p></div>
      </div>`;
    } else if (this.detail === 'confusion') {
      html += confusionChart(sm.confusion, this.datasetNames, { title: t('validate.confusion'), trueLabel: t('validate.true'), predLabel: t('validate.predicted') });
    } else if (this.detail === 'classes') {
      const cols = [{ key: 'name', label: t('validate.class'), html: (r) => `<i class="swatch" style="background:${classColor(r.cls)}"></i>${escapeHtml(r.name)}` }, { key: 'instances', label: t('validate.instances'), num: true }, { key: 'p', label: 'P', num: true, fmt: f3 }, { key: 'r', label: 'R', num: true, fmt: f3 }, { key: 'map50', label: 'mAP50', num: true, fmt: f3 }, { key: 'map', label: 'mAP50-95', num: true, fmt: f3 }];
      if (sm.second) cols.push({ key: 'm2', label: `${this.secondLabel} mAP50-95`, num: true, fmt: f3 });
      html += table(cols, sm.perClass.map((r) => ({ ...r, name: this.datasetNames[r.cls] ?? r.name, m2: r.second?.map ?? 0 })));
    } else {
      html += table([{ key: 'name', label: t('validate.picture') }, { key: 'labels', label: t('validate.labels'), num: true }, { key: 'preds', label: t('validate.predictions'), num: true }, { key: 'tp50', label: 'TP@50', num: true }],
        sm.perImage, { rowAttr: (r, i) => `data-act="openImage" data-value="${i}"`, cls: 'clickable' });
    }
    return html;
  }

  setProgress(text) {
    const el = this.host?.querySelector('[data-progress]');
    if (el) el.textContent = text;
    this.app.progressStatus(text);
  }

  async run() {
    const s = this.app.settings();
    if (this.app.desktop && s.validateEngine === 'python') return this.runPython();
    const engine = await this.app.ensureModel();
    if (!engine) return undefined;
    const model = engine.model;
    let dataset;
    try {
      dataset = this.dataset?.id === s.validateDataset ? this.dataset : await this.app.openDataset(s.validateDataset);
    } catch (error) {
      return this.app.error('error.dataset', error);
    }
    this.dataset = dataset;
    const images = dataset.images(s.validateSplit);
    if (!images.length) return this.app.notify('error', t('validate.noImages', { split: s.validateSplit }));
    const names = dataset.names;
    this.datasetNames = names;
    const firstLabel = images.map((im) => dataset.labelOf(im.rel)).find(Boolean);
    const dataTask = dataset.yaml.task || (firstLabel ? taskFromLabels(await readText(firstLabel), dataset.yaml.kptShape) : 'classify');
    if (dataTask !== model.task) return this.app.notify('error', t('validate.taskMismatch', { data: t(`task.${dataTask}`), model: t(`task.${model.task}`) }));
    if (model.task !== 'classify' && model.names.length && names.length && !names.every((n, i) => sameName(n, model.names[i] ?? ''))) this.app.log(later('validate.namesDiffer'), 'warn');
    this.running = true;
    this.stopping = false;
    this.summary = null;
    this.python = null;
    this.render();
    const validator = new Validator(model.task, names);
    this.secondLabel = model.task === 'segment' ? 'Mask' : model.task === 'pose' ? 'Pose' : '';
    let time = 0;
    this.items = [];
    try {
      for (let i = 0; i < images.length && !this.stopping; i += 1) {
        const im = images[i];
        this.setProgress(t('validate.progress', { n: i + 1, total: images.length }));
        const bitmap = await loadBitmap(im.ref);
        const out = await engine.predict(bitmap, { conf: 0.001, iou: 0.7, maxDet: 300 });
        time += out.timing.total;
        if (model.task === 'classify') {
          const truth = dataset.classOf(im.rel);
          const toData = (cls) => { const k = names.findIndex((n) => sameName(n, model.names[cls] ?? '')); return k >= 0 ? k : names.length; };
          const top = out.result.top.map((x) => ({ ...x, cls: toData(x.cls) }));
          validator.addClassification(im.rel, truth, top);
          this.items.push({ ref: im.ref, truth: null });
        } else {
          const labelRef = dataset.labelOf(im.rel);
          const gts = labelRef ? parseLabels(await readText(labelRef), model.task, bitmap.width, bitmap.height, names, dataset.yaml.kptShape) : [];
          const preds = out.result.detections;
          let extra = null;
          if (model.task === 'pose') extra = preds.map((p) => gts.map((g) => (p.keypoints && g.keypoints ? oks(p.keypoints, g.keypoints, (g.box[2] - g.box[0]) * (g.box[3] - g.box[1]) * 0.53) : 0)));
          if (model.task === 'segment') {
            const sc = MASK_SIDE / Math.max(bitmap.width, bitmap.height);
            const w = Math.max(1, Math.round(bitmap.width * sc));
            const h = Math.max(1, Math.round(bitmap.height * sc));
            const gm = gts.map((g) => rasterizePolygon(g.polygon ?? [[g.box[0], g.box[1]], [g.box[2], g.box[1]], [g.box[2], g.box[3]], [g.box[0], g.box[3]]], w, h, sc));
            extra = preds.map((p) => {
              const pm = p.mask ? predMaskGrid(p.mask, out.geometry, sc, w, h) : new Uint8Array(w * h);
              return gm.map((g) => maskIou(pm, g));
            });
          }
          validator.addImage(im.rel, preds, gts, extra);
          this.items.push({ ref: im.ref, truth: gts });
        }
        bitmap.close?.();
        if (i % 2 === 0) await nextFrame();
      }
      this.summary = { ...validator.summary(), speed: time / Math.max(1, validator.images) };
      this.app.log(this.summary.task === 'classify'
        ? later('log.validateClassify', { top1: pct(this.summary.top1), top5: pct(this.summary.top5), n: this.summary.images })
        : later('log.validate', { map50: f3(this.summary.box.map50), map: f3(this.summary.box.map), n: this.summary.images }));
    } catch (error) {
      this.app.error('error.validate', error);
    } finally {
      this.running = false;
      this.setProgress('');
      this.render();
    }
    return undefined;
  }

  /** Ultralytics validates the same model (desktop, Python). */
  async runPython() {
    const s = this.app.settings();
    const model = this.app.currentModelPath();
    if (!model) return this.app.notify('error', t('validate.needModelFile'));
    const data = await this.app.datasetYamlPath(s.validateDataset);
    if (!data) return this.app.notify('error', t('validate.needDataset'));
    this.running = true;
    this.summary = null;
    this.python = null;
    this.render();
    try {
      const result = await this.app.pythonJob({ kind: 'val', model, data, split: s.validateSplit, imgsz: this.app.engine()?.model?.imgsz?.[0] ?? 640, device: s.trainDevice }, (ev) => {
        if (ev.type === 'progress') this.setProgress(ev.text ?? '');
      });
      this.python = result;
    } catch (error) {
      this.app.error('error.validate', error);
    } finally {
      this.running = false;
      this.setProgress('');
      this.render();
    }
    return undefined;
  }

  exportCsv() {
    const sm = this.summary;
    if (!sm) return;
    let rows;
    if (sm.task === 'classify') rows = [['metric', 'value'], ['top1', sm.top1], ['top5', sm.top5], ['images', sm.images]];
    else {
      rows = [['class', 'instances', 'P', 'R', 'mAP50', 'mAP50-95']];
      rows.push(['all', sm.instances, sm.box.mp, sm.box.mr, sm.box.map50, sm.box.map]);
      for (const r of sm.perClass) rows.push([this.datasetNames[r.cls] ?? r.name, r.instances, r.p, r.r, r.map50, r.map]);
    }
    this.app.saveText('validation.csv', `﻿${rows.map((r) => r.map((v) => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(4) : String(v))).join(',')).join('\n')}\n`, 'text/csv');
  }

  async act(act, el) {
    if (act === 'run') await this.run();
    else if (act === 'stop') { this.stopping = true; this.app.cancelPython?.(); }
    else if (act === 'exportCsv') this.exportCsv();
    else if (act === 'detail') { this.detail = el.dataset.value; this.host.querySelector('[data-results]').innerHTML = this.resultsHtml(); }
    else if (act === 'openDataset') {
      const ds = await this.app.pickDataset();
      if (ds) { this.dataset = ds; this.app.update({ validateDataset: ds.id }); this.render(); }
    } else if (act === 'openImage') {
      const item = this.items?.[Number(el.dataset.value)];
      if (item) this.app.openPicture(item.ref, { truth: item.truth });
    }
  }

  settingsChanged(keys) { if (keys.some((k) => k.startsWith('validate'))) this.render(); }
  modelChanged() { this.summary = null; this.python = null; this.render(); }
}

