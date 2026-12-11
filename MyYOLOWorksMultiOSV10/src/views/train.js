// The Train view (desktop): a YOLO model (v8 … 26, any size and task, pretrained or from scratch)
// trained on a dataset by Ultralytics in the program's own Python environment. The losses and the
// validation numbers are drawn epoch by epoch; at the end the best weights can be turned into ONNX and
// loaded here at once. The web version explains that training needs the desktop program.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import { FAMILY_LABELS, MODELS } from '../yolo/catalog.js';
import { IMAGE_SIZES, TRAIN_DEVICES, TRAIN_OPTIMIZERS } from '../domain/settings.js';
import { lineChart } from '../ui/charts.js';
import { actButton, checkInput, desktopOnly, f3, formRow, metricCards, numberInput, selectInput, viewBar } from './common.js';

const LOSS_COLORS = ['#FF444F', '#FC6D2F', '#BD00FF', '#00B4FF'];
const METRIC_COLORS = ['#042AFF', '#FF6FDD', '#00DFB7', '#26C000'];

/** Training models in the picker: grouped by family. */
export function modelOptionsHtml(current, task = null) {
  return Object.entries(FAMILY_LABELS).map(([family, label]) => {
    const list = MODELS.filter((m) => m.family === family && (!task || m.task === task));
    if (!list.length) return '';
    return `<optgroup label="${escapeHtml(label)}">${list.map((m) => `<option value="${m.id}" ${m.id === current ? 'selected' : ''}>${escapeHtml(`${m.label} · ${m.task}`)}</option>`).join('')}</optgroup>`;
  }).join('');
}

export class TrainView {
  constructor(app) {
    this.app = app;
    this.running = false;
    this.epochs = []; // { epoch, metrics }
    this.total = 0;
    this.result = null;
    this.status = '';
    this.started = 0;
  }

  mount(host) {
    this.host = host;
    this.render();
  }

  unmount() { this.host = null; }

  formHtml() {
    const s = this.app.settings();
    const datasets = this.app.datasetChoices();
    return `<div class="form-grid">
      ${formRow('model', t('train.model'), `<select data-setting="trainModel" data-icon="model">${modelOptionsHtml(s.trainModel)}</select>`, t('train.modelTip'))}
      ${formRow('sparkles', t('train.scratch'), checkInput('trainFromScratch', s.trainFromScratch), t('train.scratchTip'))}
      ${formRow('dataset', t('train.dataset'), selectInput('trainDataset', datasets.map((d) => [d.id, d.label]), s.trainDataset, { glyph: 'dataset' }))}
      ${formRow('refresh', t('train.epochs'), numberInput('trainEpochs', s.trainEpochs, { min: 1, max: 1000 }))}
      ${formRow('ruler', t('train.imgsz'), selectInput('trainImgsz', IMAGE_SIZES.map((v) => [v, `${v} px`]), s.trainImgsz))}
      ${formRow('layers', t('train.batch'), numberInput('trainBatch', s.trainBatch, { min: -1, max: 256 }), t('train.batchTip'))}
      ${formRow('chip', t('train.device'), selectInput('trainDevice', TRAIN_DEVICES.map((d) => [d, t(`device.${d}`)]), s.trainDevice))}
      ${formRow('speed', t('train.workers'), numberInput('trainWorkers', s.trainWorkers, { min: 0, max: 32 }))}
      ${formRow('gear', t('train.optimizer'), selectInput('trainOptimizer', TRAIN_OPTIMIZERS.map((o) => [o, o === 'auto' ? t('train.auto') : o]), s.trainOptimizer))}
      ${formRow('percent', t('train.lr0'), numberInput('trainLr0', s.trainLr0, { min: 0.00001, max: 1, step: 0.001 }))}
      ${formRow('hourglass', t('train.patience'), numberInput('trainPatience', s.trainPatience, { min: 0, max: 1000 }), t('train.patienceTip'))}
      ${formRow('flipH', t('train.fliplr'), numberInput('trainFliplr', s.trainFliplr, { min: 0, max: 1, step: 0.1 }))}
      ${formRow('launcher', t('train.mosaic'), checkInput('trainMosaic', s.trainMosaic))}
      ${formRow('save', t('train.cache'), checkInput('trainCache', s.trainCache), t('train.cacheTip'))}
      ${formRow('speed', t('train.amp'), checkInput('trainAmp', s.trainAmp), t('train.ampTip'))}
      ${formRow('exportFile', t('train.exportOnnx'), checkInput('trainExportOnnx', s.trainExportOnnx), t('train.exportOnnxTip'))}
      ${formRow('tag', t('train.name'), `<input type="text" data-setting="trainName" value="${escapeHtml(s.trainName)}" placeholder="${escapeHtml(t('train.namePlaceholder'))}" />`)}
    </div>`;
  }

  progressHtml() {
    const last = this.epochs[this.epochs.length - 1];
    const fraction = this.total ? this.epochs.length / this.total : 0;
    const elapsed = this.started ? (Date.now() - this.started) / 1000 : 0;
    const eta = fraction > 0 && this.running ? elapsed / fraction - elapsed : 0;
    const m = last?.metrics ?? {};
    const pick = (re) => { const k = Object.keys(m).find((key) => re.test(key)); return k ? m[k] : null; };
    const cards = [
      [t('train.epoch'), this.total ? `${this.epochs.length} / ${this.total}` : '—'],
      ['mAP50', pick(/mAP50\(/) != null ? f3(pick(/mAP50\(/)) : '—'],
      ['mAP50-95', pick(/mAP50-95\(/) != null ? f3(pick(/mAP50-95\(/)) : '—'],
      [t('train.elapsed'), `${Math.round(elapsed)} s`],
      [t('train.eta'), eta ? `${Math.round(eta)} s` : '—'],
    ];
    const keys = Object.keys(this.epochs[0]?.metrics ?? {});
    const series = (re, colors) => keys.filter((k) => re.test(k)).slice(0, 4).map((k, i) => ({ name: k.replace(/^(train|val|metrics)\//, '$1 '), color: colors[i % colors.length], points: this.epochs.map((e) => [e.epoch, e.metrics[k]]) }));
    const losses = series(/^train\/.*loss/, LOSS_COLORS);
    const metrics = series(/^metrics\//, METRIC_COLORS);
    const valLoss = series(/^val\/.*loss/, LOSS_COLORS);
    return `<div class="progress-line"><div class="progress-bar"><i style="width:${(fraction * 100).toFixed(1)}%"></i></div><span>${escapeHtml(this.status)}</span></div>
      ${metricCards(cards)}
      ${this.epochs.length ? `<div class="chart-grid">
        <div><h4>${escapeHtml(t('train.lossTrain'))}</h4>${lineChart(losses, { xLabel: t('train.epoch') })}</div>
        <div><h4>${escapeHtml(t('train.metrics'))}</h4>${lineChart(metrics, { xLabel: t('train.epoch'), yMin: 0, yMax: 1 })}</div>
        ${valLoss.length ? `<div><h4>${escapeHtml(t('train.lossVal'))}</h4>${lineChart(valLoss, { xLabel: t('train.epoch') })}</div>` : ''}
      </div>` : ''}
      ${this.result ? `<div class="result-box">
        <h4>${escapeHtml(t('train.done'))}</h4>
        <p><b>${escapeHtml(t('train.best'))}</b> <code>${escapeHtml(this.result.best ?? '')}</code></p>
        ${this.result.onnx ? `<p><b>ONNX</b> <code>${escapeHtml(this.result.onnx)}</code></p>` : ''}
        <div class="empty-actions">${this.result.onnx ? actButton('loadOnnx', 'play', t('train.load'), { primary: true }) : ''}${actButton('openFolder', 'folderOpen', t('train.openFolder'))}${actButton('exportBest', 'exportFile', t('train.exportOther'))}</div>
      </div>` : ''}`;
  }

  render() {
    if (!this.host) return;
    if (!this.app.desktop) { this.host.innerHTML = `<div class="view-scroll">${desktopOnly(t('view.train'))}</div>`; return; }
    const env = this.app.pythonState();
    const bar = viewBar([
      this.running ? actButton('stop', 'stop', t('train.stop'), { primary: true }) : actButton('start', 'play', t('train.start'), { primary: true, tip: t('train.startTip') }),
      actButton('packages', 'package', env.ready ? t('train.envReady') : t('train.envMissing'), { tip: t('train.envTip'), cls: env.ready ? '' : 'warn' }),
      actButton('reset', 'refresh', t('train.resetForm'), { disabled: this.running, labeled: false }),
    ], `<span class="view-note">${escapeHtml(env.summary ?? '')}</span>`);
    this.host.innerHTML = `${bar}<div class="view-scroll"><fieldset ${this.running ? 'disabled' : ''} class="plain">${this.formHtml()}</fieldset><div data-progress-host>${this.progressHtml()}</div></div>`;
  }

  updateProgress() {
    const host = this.host?.querySelector('[data-progress-host]');
    if (host) host.innerHTML = this.progressHtml();
  }

  async start() {
    const s = this.app.settings();
    const ready = await this.app.ensurePython();
    if (!ready) return;
    const data = await this.app.datasetYamlPath(s.trainDataset);
    if (!data) { this.app.notify('error', t('validate.needDataset')); return; }
    let weights = `${s.trainModel}.yaml`;
    if (!s.trainFromScratch) {
      weights = await this.app.ensureWeights(s.trainModel);
      if (!weights) return;
    }
    this.running = true;
    this.epochs = [];
    this.total = s.trainEpochs;
    this.result = null;
    this.started = Date.now();
    this.status = t('train.starting');
    this.render();
    const job = {
      kind: 'train', model: weights, data, epochs: s.trainEpochs, imgsz: s.trainImgsz, batch: s.trainBatch, device: s.trainDevice, workers: s.trainWorkers,
      optimizer: s.trainOptimizer, lr0: s.trainLr0, patience: s.trainPatience, cache: s.trainCache, amp: s.trainAmp, mosaic: s.trainMosaic ? 1.0 : 0.0, fliplr: s.trainFliplr,
      name: s.trainName || `${s.trainModel}-${s.trainDataset}`, export_onnx: s.trainExportOnnx,
    };
    try {
      this.result = await this.app.pythonJob(job, (ev) => {
        if (ev.type === 'epoch') {
          this.total = ev.epochs ?? this.total;
          this.epochs.push({ epoch: ev.epoch, metrics: ev.metrics ?? {} });
          this.status = t('train.epochDone', { n: ev.epoch, total: this.total });
          this.updateProgress();
        } else if (ev.type === 'progress') {
          this.status = ev.text ?? this.status;
          this.updateProgress();
        }
      });
      this.status = t('train.finished');
      this.app.notify('success', t('train.finished'));
    } catch (error) {
      this.status = t('train.failed');
      if (!error?.cancelled) this.app.error('error.train', error);
    } finally {
      this.running = false;
      this.render();
    }
  }

  async act(act) {
    if (act === 'start') await this.start();
    else if (act === 'stop') this.app.cancelPython();
    else if (act === 'packages') this.app.openSettings('packages');
    else if (act === 'reset') {
      this.app.update({ trainEpochs: 10, trainImgsz: 640, trainBatch: 8, trainDevice: 'auto', trainWorkers: 2, trainOptimizer: 'auto', trainLr0: 0.01, trainPatience: 50, trainCache: false, trainAmp: true, trainMosaic: true, trainFliplr: 0.5, trainName: '', trainFromScratch: false });
      this.render();
    } else if (act === 'loadOnnx' && this.result?.onnx) await this.app.loadModelPath(this.result.onnx);
    else if (act === 'openFolder' && this.result?.save_dir) this.app.openFolder(this.result.save_dir);
    else if (act === 'exportBest' && this.result?.best) { this.app.update({ exportSource: this.result.best }); this.app.showView('export'); }
  }

  settingsChanged(keys) { if (keys.some((k) => k.startsWith('train'))) { /* the form already shows the value */ } }
  modelChanged() {}
  pythonChanged() { if (!this.running) this.render(); }
}
