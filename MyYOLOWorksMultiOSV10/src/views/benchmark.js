// The Benchmark view: how fast the models run here, on each inference backend the browser offers
// (WebAssembly, WebGPU, WebGL, WebNN): warm-up runs, then timed runs on the same picture; the mean
// preparation, inference and decoding times, the frames per second and the slowest / fastest run.
import { escapeHtml } from '../ui/dom.js';
import { later, t } from '../i18n.js';
import { BACKENDS, YoloEngine } from '../yolo/engine.js';
import { loadBitmap, sampleImageRefs } from '../yolo/source.js';
import { barChart } from '../ui/charts.js';
import { actButton, emptyState, formRow, ms, nextFrame, numberInput, table, viewBar } from './common.js';

export class BenchmarkView {
  constructor(app) {
    this.app = app;
    this.rows = [];
    this.running = false;
    this.stopping = false;
    this.available = null;
    this.models = null; // chosen model keys; null = the current model
  }

  mount(host) {
    this.host = host;
    this.render();
    if (!this.available) this.app.availableBackends().then((list) => { this.available = list; this.render(); });
  }

  unmount() { this.host = null; }

  render() {
    if (!this.host) return;
    const s = this.app.settings();
    const choices = this.app.modelChoices();
    const chosen = new Set(this.models ?? [this.app.currentModelKey()].filter(Boolean));
    const backends = BACKENDS.map((b) => {
      const ok = !this.available || this.available.includes(b);
      return `<label class="check-chip ${ok ? '' : 'off'}" title="${escapeHtml(ok ? t(`backend.${b}`) : t('bench.unavailable'))}"><input type="checkbox" data-bench-backend="${b}" ${s.benchBackends.includes(b) ? 'checked' : ''} ${ok ? '' : 'disabled'} /><span>${escapeHtml(t(`backend.${b}`))}</span></label>`;
    }).join('');
    const models = choices.map((m) => `<label class="check-chip" title="${escapeHtml(m.label)}"><input type="checkbox" data-bench-model="${escapeHtml(m.key)}" ${chosen.has(m.key) ? 'checked' : ''} /><span>${escapeHtml(m.label)}</span></label>`).join('');
    const bar = viewBar([
      this.running ? actButton('stop', 'stop', t('bench.stop'), { primary: true }) : actButton('run', 'play', t('bench.run'), { primary: true }),
      actButton('clear', 'trash', t('bench.clear'), { disabled: this.running || !this.rows.length, labeled: false }),
    ], `<span class="view-note" data-progress></span>`);
    const best = this.rows.filter((r) => r.fps);
    const results = this.rows.length ? `${table([
      { key: 'model', label: t('bench.model') }, { key: 'backend', label: t('bench.backend'), fmt: (v, r) => `${t(`backend.${v}`)}${r.fellBack ? ` → ${t(`backend.${r.used}`)}` : ''}` },
      { key: 'pre', label: t('bench.pre'), num: true, fmt: (v) => (v ? ms(v) : '—') }, { key: 'infer', label: t('bench.infer'), num: true, fmt: (v) => (v ? ms(v) : '—') },
      { key: 'post', label: t('bench.post'), num: true, fmt: (v) => (v ? ms(v) : '—') }, { key: 'min', label: t('bench.min'), num: true, fmt: (v) => (v ? ms(v) : '—') },
      { key: 'max', label: t('bench.max'), num: true, fmt: (v) => (v ? ms(v) : '—') }, { key: 'fps', label: 'FPS', num: true, fmt: (v, r) => (r.error ? r.error : v ? v.toFixed(1) : '—') },
    ], this.rows)}${best.length ? `<h4>${escapeHtml(t('bench.chart'))}</h4>${barChart(best.map((r) => ({ label: `${r.model} · ${r.backend}`, value: r.fps, color: r.backend === 'wasm' ? '#0BDBEB' : r.backend === 'webgpu' ? '#FF6FDD' : r.backend === 'webgl' ? '#FC6D2F' : '#26C000' })), { unit: ' FPS', labelWidth: 200 })}` : ''}` : emptyState('benchmark', t('bench.emptyTitle'), t('bench.emptyText'));
    this.host.innerHTML = `${bar}<div class="view-scroll">
      <div class="form-strip">${formRow('refresh', t('bench.runs'), numberInput('benchRuns', s.benchRuns, { min: 1, max: 500 }))}${formRow('hourglass', t('bench.warmup'), numberInput('benchWarmup', s.benchWarmup, { min: 0, max: 50 }))}</div>
      <h4>${escapeHtml(t('bench.backends'))}</h4><div class="chip-row">${backends}</div>
      <h4>${escapeHtml(t('bench.models'))}</h4><div class="chip-row">${models}</div>
      ${results}</div>`;
  }

  setProgress(text) {
    const el = this.host?.querySelector('[data-progress]');
    if (el) el.textContent = text;
    this.app.progressStatus(text);
  }

  async run() {
    const s = this.app.settings();
    const keys = this.models ?? [this.app.currentModelKey()].filter(Boolean);
    if (!keys.length) { this.app.notify('info', t('bench.noModel')); return; }
    this.running = true;
    this.stopping = false;
    this.render();
    const picture = await loadBitmap(sampleImageRefs()[0]);
    const engine = new YoloEngine();
    try {
      for (const key of keys) {
        const choice = this.app.modelChoices().find((m) => m.key === key);
        if (!choice) continue;
        const bytes = await this.app.modelBytes(choice.ref);
        for (const backend of s.benchBackends) {
          if (this.stopping) break;
          const row = { model: choice.label, backend, used: backend };
          this.rows.push(row);
          try {
            this.setProgress(t('bench.loading', { model: choice.label, backend: t(`backend.${backend}`) }));
            await engine.load(bytes, { name: choice.label, backend });
            row.used = engine.backend;
            row.fellBack = engine.backend !== backend;
            for (let i = 0; i < s.benchWarmup && !this.stopping; i += 1) await engine.predict(picture);
            const times = [];
            for (let i = 0; i < s.benchRuns && !this.stopping; i += 1) {
              this.setProgress(t('bench.progress', { model: choice.label, backend: t(`backend.${backend}`), n: i + 1, total: s.benchRuns }));
              times.push((await engine.predict(picture)).timing);
              if (i % 4 === 3) await nextFrame();
            }
            const mean = (k) => times.reduce((sum, x) => sum + x[k], 0) / Math.max(1, times.length);
            Object.assign(row, { pre: mean('pre'), infer: mean('infer'), post: mean('post'), min: Math.min(...times.map((x) => x.total)), max: Math.max(...times.map((x) => x.total)), fps: 1000 / mean('total') });
            this.app.log(later('log.bench', { model: choice.label, backend: () => t(`backend.${row.used}`), fps: row.fps.toFixed(1), ms: mean('infer').toFixed(1) }));
          } catch (error) {
            row.error = error?.message ?? String(error);
            this.app.log(`${choice.label} / ${backend}: ${row.error}`, 'error');
          }
          this.render();
        }
      }
    } finally {
      await engine.dispose();
      picture.close?.();
      this.running = false;
      this.setProgress('');
      this.render();
    }
  }

  change(target) {
    if (target.dataset.benchBackend) {
      const set = new Set(this.app.settings().benchBackends);
      if (target.checked) set.add(target.dataset.benchBackend); else set.delete(target.dataset.benchBackend);
      this.app.update({ benchBackends: BACKENDS.filter((b) => set.has(b)) }, { quiet: true });
      return true;
    }
    if (target.dataset.benchModel) {
      const set = new Set(this.models ?? [this.app.currentModelKey()].filter(Boolean));
      if (target.checked) set.add(target.dataset.benchModel); else set.delete(target.dataset.benchModel);
      this.models = [...set];
      return true;
    }
    return false;
  }

  async act(act) {
    if (act === 'run') await this.run();
    else if (act === 'stop') this.stopping = true;
    else if (act === 'clear') { this.rows = []; this.render(); }
  }

  settingsChanged() {}
  modelChanged() { if (!this.running) this.render(); }
}
