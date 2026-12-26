// A motion study on show: the engine works out where every part is at each step, the view then only
// moves the parts, so it runs as smoothly as the screen does. The model itself stays as it is.
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button } from '../ui.js';

const RATE = 30; // steps of a study in a second
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export class Player {
  constructor(models) { this.m = models; this.at = 0; this.on = false; this.speed = 1; this.round = true; }
  get doc() { return this.m.now; }
  get study() { const d = this.doc; return d?.studies?.find((s) => s.id === d.study) ?? d?.studies?.[0] ?? null; }
  get seconds() { return Math.max(0.2, (this.study?.steps ?? RATE) / RATE); }
  /** After every step of the model: which motions it has now. What was worked out is old. */
  async renew(d) {
    const was = this.on && d === this.doc;
    this.rest();
    this.m.view?.notes('trace', null);
    d.frames = null;
    // Only parts with joints can move.
    const { result } = d.state.sketch === null && d.jointed !== false ? await d.engine.ask('run', { id: 'motion.list', params: {} }).catch(() => ({ result: {} })) : { result: {} };
    // An exploded view comes apart, waits and goes together again.
    const apart = result.studies ? await d.engine.ask('run', { id: 'explode.list', params: {} }).catch(() => ({ result: {} })) : { result: {} };
    d.studies = [...(result.studies ?? []), ...(apart.result.views ?? []).map((v) => ({ id: `view${v.id}`, view: v.id, name: v.name, steps: 150 }))];
    if (d !== this.doc) return;
    this.bar();
    if (was && this.study) await this.start();
  }
  async frames() {
    const d = this.doc;
    const s = this.study;
    if (d.frames?.of !== s.id) { const f = await d.engine.scene('frames', s.view ? { view: s.view } : { study: s.id, count: Math.min(600, Math.max(30, Math.round(s.steps))) }); d.frames = { of: s.id, ...f, box: this.reach(d, f) }; }
    return d.frames;
  }
  /** The room all of the motion takes: two corners. */
  reach(d, f) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    f.names.forEach((name, i) => {
      const b = d.scene.bodies.find((x) => x.name === name);
      if (!b) return;
      const [a, z] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
      for (let k = 0; k < b.at[1]; k++) { const v = d.scene.n[b.at[0] + k]; const c = k % 3; if (v < a[c]) a[c] = v; if (v > z[c]) z[c] = v; }
      for (let k = 0; k < f.count; k += f.count > 30 ? 3 : 1) {
        const m = (k * f.names.length + i) * 12;
        for (let c = 0; c < 8; c++) { const p = [0, 1, 2].map((j) => (c >> j & 1 ? z[j] : a[j])); for (let j = 0; j < 3; j++) { const v = f.n[m + j * 4] * p[0] + f.n[m + j * 4 + 1] * p[1] + f.n[m + j * 4 + 2] * p[2] + f.n[m + j * 4 + 3]; if (v < low[j]) low[j] = v; if (v > high[j]) high[j] = v; } }
      }
    });
    return Number.isFinite(low[0]) ? [low, high] : undefined;
  }
  async start() {
    if (this.on || !this.study || this.m.tool || this.m.form) return;
    const d = this.doc;
    this.on = true;
    this.bar();
    try { await this.frames(); } catch (e) { this.on = false; this.bar(); this.m.fail(e); return; }
    if (d !== this.doc || !this.on) return;
    if (this.at >= 1) this.at = 0;
    this.last = performance.now();
    const turn = this.turn = (this.turn ?? 0) + 1;
    const step = (now) => {
      if (!this.on || turn !== this.turn) return;
      if (this.m.app.view === 'model') { this.at += ((now - this.last) / 1000 / this.seconds) * this.speed; if (this.at >= 1) { if (this.round) this.at %= 1; else { this.at = 1; this.pause(); } } this.show(); }
      this.last = now;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  pause() { this.on = false; this.bar(); }
  /** Back to where the model stands. */
  rest() { this.on = false; this.at = 0; this.m.view?.pose(null); this.bar(); }
  async to(at) { this.on = false; this.at = at; await this.frames(); this.show(); this.bar(); }
  /** The parts where they are now, between the two steps next to it. */
  show() {
    const f = this.doc?.frames;
    if (!f) return;
    const k = this.at * (f.count - 1);
    const a = Math.min(f.count - 1, Math.floor(k));
    const b = Math.min(f.count - 1, a + 1);
    const t = k - a;
    const size = f.names.length * 12;
    this.m.view.deep = f.box?.[0][2];
    this.m.view.pose(new Map(f.names.map((name, i) => { const [p, q] = [a * size + i * 12, b * size + i * 12]; return [name, Float32Array.from({ length: 12 }, (_, j) => f.n[p + j] * (1 - t) + f.n[q + j] * t)]; })));
    const s = $('#play3 [data-at3]');
    if (s) s.value = this.at * 1000;
    const w = $('#play3 output');
    if (w) w.textContent = `${(this.at * this.seconds).toFixed(1)} / ${this.seconds.toFixed(1)} ${L('초', 's')}`;
  }
  bar() {
    const box = $('#play3');
    if (!box) return;
    const all = this.doc?.studies ?? [];
    box.hidden = !all.length || this.m.sketch !== null;
    if (box.hidden) { box.innerHTML = ''; return; }
    box.innerHTML = `${button('play3', this.on ? 'pause' : 'play', this.on ? L('멈춤', 'Pause') : L('움직이기', 'Play'), { text: false, tip: `${this.on ? L('멈춤', 'Pause') : L('움직이기', 'Play')} [P]` })}${button('rest3', 'stop', L('처음 자리로', 'Back to rest'), { text: false })}${all.length > 1 ? `<select data-study3 aria-label="${L('동작 고르기', 'Choose a motion')}">${all.map((s) => `<option value="${s.id}" ${s === this.study ? 'selected' : ''}>${esc(this.m.called(s.name))}</option>`).join('')}</select>` : ''}<input type="range" data-at3 min="0" max="1000" step="1" value="${this.at * 1000}" aria-label="${L('동작의 어느 때', 'Where in the motion')}"><output></output><select data-speed3 aria-label="${L('빠르기', 'Speed')}" title="${L('빠르기', 'Speed')}">${SPEEDS.map((v) => `<option value="${v}" ${v === this.speed ? 'selected' : ''}>× ${v}</option>`).join('')}</select>${button('round3', 'sync', L('되풀이', 'Repeat'), { text: false, cls: this.round ? 'on' : '' })}`;
    this.said();
  }
  said() { const w = $('#play3 output'); if (w) w.textContent = `${(this.at * this.seconds).toFixed(1)} / ${this.seconds.toFixed(1)} ${L('초', 's')}`; }
  /** Answers true for what is typed or moved on the bar. */
  changed(t) {
    const { at3, speed3, study3 } = t.dataset;
    if (at3 !== undefined) { this.to(Number(t.value) / 1000).catch((e) => this.m.fail(e)); return true; }
    if (speed3 !== undefined) { this.speed = Number(t.value); return true; }
    if (study3 !== undefined) { this.doc.study = this.doc.studies.find((s) => String(s.id) === t.value)?.id; this.doc.frames = null; const was = this.on; this.rest(); if (was) this.start(); return true; }
    return false;
  }
}
