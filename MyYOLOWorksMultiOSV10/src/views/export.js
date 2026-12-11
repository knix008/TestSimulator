// The Export view (desktop): PyTorch weights (.pt — a downloaded model, a trained one or any file)
// turned by Ultralytics into another format: ONNX (which this program runs), TorchScript, OpenVINO,
// TFLite, TensorFlow SavedModel, CoreML, NCNN or TensorRT, with the picture size, half precision,
// dynamic shapes, simplification, opset and built-in NMS. The ONNX result can be loaded at once.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import { EXPORT_FORMATS, IMAGE_SIZES } from '../domain/settings.js';
import { actButton, checkInput, desktopOnly, emptyState, formRow, numberInput, selectInput, viewBar } from './common.js';
import { modelOptionsHtml } from './train.js';

export class ExportView {
  constructor(app) {
    this.app = app;
    this.running = false;
    this.result = null;
    this.status = '';
  }

  mount(host) {
    this.host = host;
    this.render();
  }

  unmount() { this.host = null; }

  render() {
    if (!this.host) return;
    if (!this.app.desktop) { this.host.innerHTML = `<div class="view-scroll">${desktopOnly(t('view.export'))}</div>`; return; }
    const s = this.app.settings();
    const fromFile = Boolean(s.exportSource);
    const bar = viewBar([
      this.running ? actButton('stop', 'stop', t('export.stop'), { primary: true }) : actButton('run', 'play', t('export.run'), { primary: true }),
      actButton('chooseFile', 'folderOpen', t('export.chooseFile'), { disabled: this.running }),
    ], `<span class="view-note">${escapeHtml(this.status)}</span>`);
    const source = fromFile
      ? formRow('file', t('export.source'), `<span class="path-field"><code>${escapeHtml(s.exportSource)}</code>${actButton('clearSource', 'close', t('export.useCatalog'), { labeled: false })}</span>`)
      : formRow('model', t('export.source'), `<select data-setting="trainModel" data-icon="model">${modelOptionsHtml(s.trainModel)}</select>`, t('export.sourceTip'));
    const result = this.result ? `<div class="result-box"><h4>${escapeHtml(t('export.done'))}</h4><p><code>${escapeHtml(this.result.path ?? '')}</code></p>
      <div class="empty-actions">${/\.onnx$/i.test(this.result.path ?? '') ? actButton('load', 'play', t('train.load'), { primary: true }) : ''}${actButton('openFolder', 'folderOpen', t('train.openFolder'))}</div></div>` : emptyState('exportFile', t('export.emptyTitle'), t('export.emptyText'));
    this.host.innerHTML = `${bar}<div class="view-scroll"><fieldset class="plain" ${this.running ? 'disabled' : ''}><div class="form-grid">
      ${source}
      ${formRow('exportFile', t('export.format'), selectInput('exportFormat', EXPORT_FORMATS.map((f) => [f, t(`format.${f}`)]), s.exportFormat))}
      ${formRow('ruler', t('train.imgsz'), selectInput('exportImgsz', IMAGE_SIZES.map((v) => [v, `${v} px`]), s.exportImgsz))}
      ${formRow('percent', t('export.half'), checkInput('exportHalf', s.exportHalf), t('export.halfTip'))}
      ${formRow('fitPage', t('export.dynamic'), checkInput('exportDynamic', s.exportDynamic), t('export.dynamicTip'))}
      ${formRow('sparkles', t('export.simplify'), checkInput('exportSimplify', s.exportSimplify))}
      ${formRow('layers', t('export.opset'), numberInput('exportOpset', s.exportOpset, { min: 0, max: 22 }), t('export.opsetTip'))}
      ${formRow('filter', t('export.nms'), checkInput('exportNms', s.exportNms), t('export.nmsTip'))}
    </div></fieldset>${result}</div>`;
  }

  async run() {
    const s = this.app.settings();
    if (!(await this.app.ensurePython())) return;
    const model = s.exportSource || await this.app.ensureWeights(s.trainModel);
    if (!model) return;
    this.running = true;
    this.result = null;
    this.status = t('export.working');
    this.render();
    try {
      this.result = await this.app.pythonJob({ kind: 'export', model, format: s.exportFormat, imgsz: s.exportImgsz, half: s.exportHalf, dynamic: s.exportDynamic, simplify: s.exportSimplify, opset: s.exportOpset || null, nms: s.exportNms }, (ev) => {
        if (ev.type === 'progress') { this.status = ev.text ?? ''; const note = this.host?.querySelector('.view-note'); if (note) note.textContent = this.status; }
      });
      this.status = t('export.done');
      this.app.notify('success', t('export.done'));
    } catch (error) {
      this.status = '';
      if (!error?.cancelled) this.app.error('error.export', error);
    } finally {
      this.running = false;
      this.render();
    }
  }

  async act(act) {
    if (act === 'run') await this.run();
    else if (act === 'stop') this.app.cancelPython();
    else if (act === 'chooseFile') {
      const path = await this.app.chooseWeightsFile();
      if (path) { this.app.update({ exportSource: path }); this.render(); }
    } else if (act === 'clearSource') { this.app.update({ exportSource: '' }); this.render(); }
    else if (act === 'load' && this.result?.path) await this.app.loadModelPath(this.result.path);
    else if (act === 'openFolder' && this.result?.path) this.app.openFolder(this.result.path.replace(/[\\/][^\\/]+$/, ''));
  }

  settingsChanged(keys) { if (keys.includes('exportSource')) this.render(); }
  modelChanged() {}
  pythonChanged() { if (!this.running) this.render(); }
}
