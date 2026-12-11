// The Model view: what the loaded ONNX model is — its task, family and version, the picture size,
// the inputs and outputs with their shapes, how its output is laid out (end-to-end, or boxes that need
// NMS), the operators the graph uses, the metadata Ultralytics wrote into it and its class names.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import { FAMILY_LABELS, formatBytes } from '../yolo/catalog.js';
import { classColor } from '../yolo/draw.js';
import { barChart } from '../ui/charts.js';
import { actButton, emptyState, metricCards, table, viewBar } from './common.js';

const shape = (dims) => `[${(dims ?? []).map((d) => (d == null || d === '' ? '?' : d)).join(', ')}]`;

export class ModelView {
  constructor(app) { this.app = app; }

  mount(host) {
    this.host = host;
    this.render();
  }

  unmount() { this.host = null; }

  render() {
    if (!this.host) return;
    const engine = this.app.engine();
    const bar = viewBar([actButton('openModel', 'folderOpen', t('model.open')) + actButton('copyInfo', 'copy', t('model.copy'), { disabled: !engine?.loaded })]);
    if (!engine?.loaded) {
      this.host.innerHTML = `${bar}<div class="view-scroll">${emptyState('model', t('model.emptyTitle'), t('model.emptyText'), actButton('openModel', 'folderOpen', t('model.open'), { primary: true }))}</div>`;
      return;
    }
    const m = engine.model;
    const info = engine.info;
    const ops = Object.entries(info.graph.opCounts ?? {}).sort((a, b) => b[1] - a[1]);
    const meta = Object.entries(info.metadata ?? {}).filter(([k]) => k !== 'names');
    this.host.innerHTML = `${bar}<div class="view-scroll">
      ${metricCards([
        [t('model.task'), t(`task.${m.task}`)], [t('model.family'), FAMILY_LABELS[m.family] ?? (m.family || '—')], [t('model.input'), `${m.imgsz[1]} × ${m.imgsz[0]}`],
        [t('model.classes'), m.nc], [t('model.layout'), t(`layout.${m.layout}`)], [t('model.size'), formatBytes(engine.bytes)], [t('model.backend'), t(`backend.${engine.backend}`)], ['opset', info.opset ?? '—'],
      ])}
      <div class="result-columns">
        <div>
          <h4>${escapeHtml(t('model.io'))}</h4>
          ${table([{ key: 'kind', label: '' }, { key: 'name', label: t('model.name') }, { key: 'type', label: t('model.type') }, { key: 'shape', label: t('model.shape') }],
            [...info.graph.inputs.map((x) => ({ kind: t('model.inputRow'), name: x.name, type: x.type, shape: shape(x.shape) })), ...info.graph.outputs.map((x) => ({ kind: t('model.outputRow'), name: x.name, type: x.type, shape: shape(x.shape) }))])}
          <h4>${escapeHtml(t('model.metadata'))}</h4>
          ${table([{ key: 'key', label: t('model.key') }, { key: 'value', label: t('model.value') }], [
            { key: 'producer', value: `${info.producer ?? ''}` }, { key: 'ir_version', value: String(info.irVersion ?? '') }, { key: 'nodes', value: String(info.graph.nodes ?? '') },
            ...meta.map(([key, value]) => ({ key, value: String(value).slice(0, 200) })),
          ])}
        </div>
        <div>
          <h4>${escapeHtml(t('model.ops', { n: ops.length }))}</h4>
          ${barChart(ops.slice(0, 18).map(([label, value]) => ({ label, value })), { labelWidth: 140 })}
          <h4>${escapeHtml(t('model.names', { n: m.names.length }))}</h4>
          <div class="name-chips">${m.names.slice(0, 1000).map((n, i) => `<span class="name-chip" title="${i}"><i style="background:${classColor(i)}"></i>${i} ${escapeHtml(n)}</span>`).join('')}</div>
        </div>
      </div></div>`;
  }

  infoText() {
    const engine = this.app.engine();
    if (!engine?.loaded) return '';
    const m = engine.model;
    const info = engine.info;
    return [
      `${engine.name}`, `task: ${m.task}`, `family: ${m.family}`, `imgsz: ${m.imgsz.join('x')}`, `layout: ${m.layout}`, `classes: ${m.nc}`, `opset: ${info.opset}`, `producer: ${info.producer}`,
      ...info.graph.inputs.map((x) => `input ${x.name} ${x.type} ${shape(x.shape)}`), ...info.graph.outputs.map((x) => `output ${x.name} ${x.type} ${shape(x.shape)}`),
      ...Object.entries(info.metadata ?? {}).map(([k, v]) => `${k}: ${v}`),
    ].join('\n');
  }

  async act(act) {
    if (act === 'openModel') await this.app.openModelFile();
    else if (act === 'copyInfo') { await this.app.copyText(this.infoText()); this.app.notify('success', t('model.copied')); }
  }

  settingsChanged() {}
  modelChanged() { this.render(); }
}
