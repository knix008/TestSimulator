// Slide show narration (package tts): with narration on, each slide's speaker notes (and,
// if chosen, its own text) are read aloud and the slide stays until the reading is done, then
// the show advances. With builds, one notes paragraph is read per click and the click follows
// the speech. Next / Previous interrupt and move on; T turns narration on / off, Shift+T
// pauses. The rest of the slide and the next slide are synthesized in the background.
// Attached to the inline show (launch.js: also Reading View) and the audience window
// (showPage.js). State goes out as 'show-tts' for the presenter view's sentence highlight.
import * as P from '../io/platform.js';
import { ttsSettings, resolveEngine, synthClip, warmUp } from './tts.js';
import { planSlide } from './text.js';
import { ClipPlayer } from './player.js';
import { liveRecording, startLiveRecording, stopLiveRecording } from './liveRecord.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Narrator {
  constructor(engine, { on, settings: s } = {}) {
    this.engine = engine;
    this.s = { ...ttsSettings(), ...(s || {}) };
    this.on = on ?? !!this.s.on;
    this.paused = false;
    this.token = 0;
    this.plans = new Map();
    this.current = null;
    this.player = new ClipPlayer({ volume: this.s.volume, pitch: this.s.pitch, rate: this.s.speed, sysVoice: this.s.sysVoice });
    this.engineInfo = null;
    this.ready = this.on ? this.prepare() : Promise.resolve();
    this.origArm = engine.armAuto.bind(engine);
    engine.armAuto = () => this.arm();
    const origDestroy = engine.destroy.bind(engine);
    engine.destroy = () => { this.destroy(); origDestroy(); };
    this._key = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 't' && e.key !== 'T')) return;
      if (e.target?.closest?.('input, textarea, [contenteditable]')) return;
      e.preventDefault();
      if (e.shiftKey) this.togglePause(); else this.toggle();
    };
    window.addEventListener('keydown', this._key);
    // the end of the show also ends a live recording (saved while the window is still there)
    engine.on('state', (st) => { if (st.ended) { this.silence(); if (liveRecording()) stopLiveRecording().catch((err) => console.warn('tts record', err)); } });
    const origEmit = engine.emit.bind(engine);
    engine.emit = (ev, ...a) => {
      if (ev === 'exit' && liveRecording()) { stopLiveRecording().catch((err) => console.warn('tts record', err)).finally(() => origEmit('exit', ...a)); return; }
      return origEmit(ev, ...a);
    };
    engine.narrator = this;
    // a presenter view that connects while a sentence is being read (opened late, reloaded) gets the
    // narration state at once — on / off and the sentence to highlight — not only at the next sentence
    this.dead = false;
    this._unhello = null;
    P.listenEvent('show-hello', () => { for (const ms of [50, 600]) setTimeout(() => this.announce(), ms); })
      .then((u) => { if (this.dead) u?.(); else this._unhello = u; }).catch(() => {});
  }

  async prepare() {
    this.engineInfo = await resolveEngine(this.s);
    if (this.engineInfo.engine === 'neural') warmUp(this.s).catch(() => {});
    this.emit();
    this.showBadge();
  }

  /** The engine's armAuto: narrate this build step, or the slide's own timing when off. */
  arm() {
    const e = this.engine;
    if (!this.on || e.opts.rehearse || e.opts.autoplay) { this.silence(); this.origArm(); return; }
    const slide = e.slide;
    // a recorded narration of the slide plays instead (Record Slide Show)
    if (e.media?.useRec && slide?.recording?.media && e.doc.settings?.useRecordings !== false) { this.silence(); this.origArm(); return; }
    this.narrate();
  }

  planFor(slide) {
    const steps = this.s.splitBuilds ? this.engine.steps?.length || 1 : 1;
    const key = `${slide.id}|${steps}|${slide.notes}`;
    let p = this.plans.get(key);
    if (!p) { p = planSlide(slide, { source: this.s.source, steps, lang: this.s.lang, fallbackLang: this.s.fallbackLang }); this.plans.set(key, p); }
    return p;
  }

  async narrate() {
    const e = this.engine;
    const tok = ++this.token;
    this.player.stop();
    clearTimeout(e.autoTimer);
    this.looping = tok;
    try { await this.narrateStep(tok); } finally { if (this.looping === tok) this.looping = 0; }
  }

  async narrateStep(tok) {
    const e = this.engine;
    await this.ready;
    if (tok !== this.token) return;
    const slide = e.slide, step = e.step;
    const plan = this.planFor(slide);
    const group = plan.groups[step] || { items: [] };
    const slideStart = performance.now();
    this.prefetch(slide, plan, step);
    if (!group.items.length) {
      this.current = null; this.emit();
      if (plan.empty) {
        // nothing to read: the slide's own timing, else a short pause (or a click)
        if (slide.transition?.advance?.after != null || e.opts.kiosk) { this.origArm(); return; }
        if (this.s.noNotesWait > 0) e.autoTimer = setTimeout(() => { if (tok === this.token && !this.paused) e.next(); }, this.s.noNotesWait * 1000);
        return;
      }
      // a build with nothing of its own to say: on to the next one
      e.autoTimer = setTimeout(() => { if (tok === this.token) this.advance(tok); }, 700);
      return;
    }
    for (let i = 0; i < group.items.length; i++) {
      const it = group.items[i];
      let clip;
      try { clip = await synthClip(it.speak, it.lang, this.s, 90, this.engineInfo); } catch (err) { console.warn('tts', err); continue; }
      if (tok !== this.token) return;
      await this.waitWhilePaused(tok);
      if (tok !== this.token) return;
      this.current = { slideId: slide.id, step, kind: it.kind, para: it.para, start: it.start, end: it.end, text: it.text };
      this.emit();
      const ok = await this.player.play(clip);
      if (!ok || tok !== this.token) return;
      const nx = group.items[i + 1];
      if (nx) await this.pause(tok, nx.para !== it.para || nx.kind !== it.kind ? this.s.gap : 0.15);
    }
    if (tok !== this.token) return;
    this.current = null; this.emit();
    // the slide's own timing still counts when it is longer than the reading
    const after = e.opts.useTimings === false ? null : slide.transition?.advance?.after;
    const last = step + 1 >= (e.steps?.length || 1);
    const extra = last && after != null ? Math.max(0, after - (performance.now() - slideStart) / 1000) : 0;
    await this.pause(tok, Math.max(this.s.gap, extra));
    if (tok === this.token) this.advance(tok);
  }

  async advance(tok) {
    await this.waitWhilePaused(tok);
    if (tok !== this.token || this.engine.ended) return;
    this.engine.next();
  }

  async pause(tok, sec) {
    const end = performance.now() + sec * 1000;
    while (performance.now() < end && tok === this.token) {
      await sleep(Math.min(80, end - performance.now()));
      if (this.paused) { const left = end - performance.now(); await this.waitWhilePaused(tok); return this.pause(tok, Math.max(0, left) / 1000); }
    }
  }
  async waitWhilePaused(tok) { while (this.paused && tok === this.token) await sleep(100); }

  /** Synthesize the rest of this slide, then the next slide, in the background. */
  prefetch(slide, plan, step) {
    if (!this.engineInfo || this.engineInfo.engine === 'system' || this.engineInfo.engine === 'none') return;
    plan.groups.forEach((g, gi) => g.items.forEach((it) => synthClip(it.speak, it.lang, this.s, gi === step ? 80 : gi > step ? 40 - gi : 1, this.engineInfo).catch(() => {})));
    const e = this.engine;
    const pos = e.order.indexOf(e.index);
    const nextIdx = e.order[pos + 1];
    const nextSlide = nextIdx != null ? e.doc.slides[nextIdx] : null;
    if (nextSlide) {
      const p = planSlide(nextSlide, { source: this.s.source, steps: this.s.splitBuilds ? Math.max(1, (nextSlide.animations || []).filter((a) => a.start === 'click').length + 1) : 1, lang: this.s.lang, fallbackLang: this.s.fallbackLang });
      p.groups.forEach((g) => g.items.forEach((it) => synthClip(it.speak, it.lang, this.s, 10, this.engineInfo).catch(() => {})));
    }
  }

  /** A live recording runs (show menu › Record Show with Narration). */
  recording() { return liveRecording(); }
  /** Stop and save the live recording (before the show window closes). */
  finishRecording() { return liveRecording() ? stopLiveRecording().catch((err) => console.warn('tts record', err)) : Promise.resolve(null); }

  silence() { this.token++; this.player.stop(); this.current = null; }

  setOn(on) {
    if (on === this.on) return;
    this.on = on;
    if (on) { this.ready = this.prepare(); this.paused = false; this.player.resume(); this.narrate(); }
    else { this.silence(); this.origArm(); }
    this.emit();
    this.showBadge();
  }
  toggle() { this.setOn(!this.on); }
  togglePause() {
    if (!this.on) return;
    this.paused = !this.paused;
    if (this.paused) { this.player.pause(); clearTimeout(this.engine.autoTimer); }
    else { this.player.resume(); if (!this.looping) this.narrate(); }
    this.emit();
    this.showBadge();
  }
  command(c) {
    if (c.cmd === 'tts') this.setOn(c.on ?? !this.on);
    else if (c.cmd === 'ttsPause') { if ((c.paused ?? !this.paused) !== this.paused) this.togglePause(); }
    else if (c.cmd === 'ttsRecord') {
      if (c.on === false) stopLiveRecording().catch((e) => console.warn(e));
      else startLiveRecording(this.engine).catch((e) => this.showError(`${this.engine.opts.labels?.ttsRecordFailed || 'Recording failed'}: ${e?.message || e}`));
    }
  }

  state() { return { on: this.on, paused: this.paused, engine: this.engineInfo?.engine || null, fallback: !!this.engineInfo?.fallback, current: this.current, index: this.engine.index }; }
  emit() {
    if (this.dead) return;   // a closed show says nothing more (its last state went out when it fell silent)
    const st = this.state();
    this.engine.emit('tts', st);
    try { P.emitEvent('show-tts', st)?.catch?.(() => {}); } catch { /* */ }
  }
  /** The current state to the presenter view only (no 'tts' event on the engine). */
  announce() {
    if (this.dead) return;
    try { P.emitEvent('show-tts', this.state())?.catch?.(() => {}); } catch { /* */ }
  }

  showError(msg) {
    this.showBadge();
    const b = this.engine.host?.querySelector('.tts-badge');
    if (b) { b.lastChild.textContent = msg; b.dataset.state = 'error'; clearTimeout(this._badgeT); this._badgeT = setTimeout(() => { b.style.opacity = '0'; }, 6000); }
  }

  /** A small on-screen badge for a moment after turning narration on / off / pause. */
  showBadge() {
    const host = this.engine.host;
    if (!host?.isConnected) return;
    let b = host.querySelector('.tts-badge');
    if (!b) { b = document.createElement('div'); b.className = 'tts-badge'; b.style.cssText = 'position:absolute;left:16px;bottom:16px;z-index:40;padding:6px 12px;border-radius:16px;background:rgba(15,23,42,.78);color:#fff;font:600 13px system-ui,sans-serif;pointer-events:none;transition:opacity .4s;display:flex;gap:6px;align-items:center'; host.appendChild(b); }
    const L = this.engine.opts.labels || {};
    const label = !this.on ? (L.ttsOff || 'Narration off') : this.paused ? (L.ttsPaused || 'Narration paused') : (L.ttsOn || 'Narration on');
    b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16"><path d="M3 9h4l5-4.5v15L7 15H3z" fill="${this.on ? '#22c55e' : '#94a3b8'}"/>${this.on && !this.paused ? '<path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="#22c55e" stroke-width="2"/>' : ''}</svg><span></span>`;
    b.lastChild.textContent = label + (this.on && this.engineInfo?.fallback ? ` · ${L.ttsSystem || 'system voice'}` : '');
    b.dataset.state = !this.on ? 'off' : this.paused ? 'paused' : 'on';
    b.style.opacity = '1';
    clearTimeout(this._badgeT);
    this._badgeT = setTimeout(() => { b.style.opacity = '0'; }, 1600);
  }

  destroy() {
    if (liveRecording()) stopLiveRecording().catch((e) => console.warn('tts record', e));
    this.silence();
    this.dead = true;
    try { this._unhello?.(); } catch { /* */ }
    this._unhello = null;
    window.removeEventListener('keydown', this._key);
    this.player.destroy();
    this.engine.armAuto = this.origArm;
  }
}

/** Attach narration to a running show (inline, Reading View, audience window). */
export function attachNarration(engine, opts = {}) {
  if (engine.opts.export || engine.opts.recording || engine.opts.live || engine.opts.single) return null;
  return new Narrator(engine, opts);
}

/** Show labels (the show windows get them from the main window: launch.js showLabels()). */
export function ttsShowLabels(t) {
  return {
    tts: t('tts.narration'), ttsPause: t('tts.pauseNarration'), ttsResume: t('tts.resumeNarration'), ttsOn: t('tts.narrationOn'), ttsOff: t('tts.narrationOff'),
    ttsPaused: t('tts.narrationPaused'), ttsSystem: t('tts.systemVoice'), ttsRecord: t('tts.recordLive'), ttsStopRecord: t('tts.stopRecordLive'), ttsRecordFailed: t('tts.recordFailed'),
  };
}

const ic = (body) => `<svg viewBox="0 0 24 24">${body}</svg>`;
const TI = {
  tts: ic('<path d="M3 9h4l5-4.5v15L7 15H3z" fill="#3b82f6"/><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="#22c55e" stroke-width="2"/><path d="M18.5 5.5a9 9 0 0 1 0 13" fill="none" stroke="#06b6d4" stroke-width="2"/>'),
  pause: ic('<rect x="6" y="5" width="4" height="14" rx="1" fill="#f59e0b"/><rect x="14" y="5" width="4" height="14" rx="1" fill="#f59e0b"/>'),
  play: ic('<path d="M7 4.5v15l12-7.5z" fill="#22c55e"/>'),
  rec: ic('<circle cx="12" cy="12" r="9" fill="#fee2e2" stroke="#ef4444" stroke-width="1.6"/><circle cx="12" cy="12" r="5" fill="#ef4444"/>'),
  stop: ic('<rect x="5" y="5" width="14" height="14" rx="2" fill="#ef4444"/>'),
};

/** Right-click menu rows of a narrated show (showMenu.js). */
export function ttsMenuItems(engine, L = {}) {
  const n = engine.narrator;
  if (!n) return [];
  const rows = [
    { label: `${L.tts || 'Narration'} (T)`, icon: TI.tts, checked: n.on, action: () => n.toggle() },
    { label: `${n.paused ? (L.ttsResume || 'Resume narration') : (L.ttsPause || 'Pause narration')} (Shift+T)`, icon: n.paused ? TI.play : TI.pause, disabled: !n.on, action: () => n.togglePause() },
  ];
  rows.push(liveRecording()
    ? { label: L.ttsStopRecord || 'Stop recording', icon: TI.stop, action: () => stopLiveRecording().catch((e) => console.warn(e)) }
    : { label: L.ttsRecord || 'Record show with narration', icon: TI.rec, action: () => startLiveRecording(engine).catch((e) => { console.warn(e); engine.emit('ttsRecord', { on: false, error: String(e?.message || e) }); }) });
  return rows;
}
