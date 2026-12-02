// Playing narration clips (package tts): PCM through WebAudio (volume, pause / resume, and a
// MediaStream of the narration for recording the show), system voices through speechSynthesis.
// If the audio context cannot start (autoplay rules), the clip's time still passes on a timer,
// so a narrated show never gets stuck.
export class ClipPlayer {
  constructor({ volume = 1, pitch = 1, rate = 1, sysVoice = '' } = {}) {
    this.volume = volume; this.pitch = pitch; this.rate = rate; this.sysVoice = sysVoice;
    this.ctx = null; this.gain = null; this.dest = null;
    this.cur = null;      // { stop(), pause(), resume() }
    this.paused = false;
  }
  audio() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }
  /** The narration as a MediaStream (live recording of the show). */
  stream() {
    const ctx = this.audio();
    if (!this.dest) { this.dest = ctx.createMediaStreamDestination(); this.gain.connect(this.dest); }
    return this.dest.stream;
  }
  setVolume(v) { this.volume = v; if (this.gain) this.gain.gain.value = v; }

  /** Play one clip → resolves true when it ended, false when stopped. */
  play(clip) {
    this.stop();
    return clip.kind === 'system' ? this.playSystem(clip) : this.playPcm(clip);
  }

  playPcm(clip) {
    const ctx = this.audio();
    return new Promise((resolve) => {
      let done = false, src = null, timer = null, startedAt = 0, offset = 0, mode = 'audio';
      const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); try { src?.stop(); } catch { /* */ } src?.disconnect(); if (this.cur === h) this.cur = null; resolve(ok); };
      const buf = ctx.createBuffer(1, Math.max(1, clip.pcm.length), clip.sampleRate);
      buf.getChannelData(0).set(clip.pcm);
      const start = (at) => {
        offset = at;
        if (ctx.state === 'running') {
          mode = 'audio';
          src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.gain);
          src.onended = () => { if (!h.pausedHere) finish(true); };
          startedAt = ctx.currentTime;
          src.start(0, at);
        } else {
          mode = 'timer';
          startedAt = performance.now() / 1000;
        }
        clearTimeout(timer);
        // the clip's time passes even when the audio cannot play (or onended is lost)
        timer = setTimeout(() => finish(true), (clip.duration - at) * 1000 + (mode === 'audio' ? 400 : 0));
      };
      const pos = () => offset + (mode === 'audio' ? ctx.currentTime - startedAt : performance.now() / 1000 - startedAt);
      const h = {
        stop: () => finish(false),
        pause: () => { if (h.pausedHere) return; h.pausedHere = true; h.at = Math.min(clip.duration, pos()); clearTimeout(timer); try { src?.stop(); } catch { /* */ } src = null; },
        resume: () => { if (!h.pausedHere) return; h.pausedHere = false; start(h.at || 0); },
        position: () => (h.pausedHere ? h.at : pos()),
      };
      this.cur = h;
      const go = () => { if (done) return; if (this.paused) { h.pausedHere = true; h.at = 0; return; } start(0); };
      if (ctx.state !== 'running') ctx.resume().catch(() => {}).finally(() => setTimeout(go, ctx.state === 'running' ? 0 : 60));
      else go();
    });
  }

  playSystem(clip) {
    const sy = window.speechSynthesis;
    return new Promise((resolve) => {
      if (!sy || typeof SpeechSynthesisUtterance === 'undefined') { setTimeout(() => resolve(true), clip.duration * 1000); return; }
      let done = false, guard = null;
      const finish = (ok) => { if (done) return; done = true; clearTimeout(guard); if (this.cur === h) this.cur = null; resolve(ok); };
      const u = new SpeechSynthesisUtterance(clip.text);
      u.lang = clip.lang;
      u.rate = this.rate; u.pitch = this.pitch; u.volume = this.volume;
      const prim = String(clip.lang || '').split('-')[0].toLowerCase();
      const vs = sy.getVoices().filter((v) => v.lang.toLowerCase().startsWith(prim));
      const v = vs.find((x) => x.name === this.sysVoice) || vs.find((x) => x.default) || vs[0];
      try { if (v) u.voice = v; } catch { /* */ }
      u.onend = () => finish(true);
      u.onerror = (e) => { if (e.error === 'interrupted' || e.error === 'canceled') finish(false); else finish(true); };
      // no voice installed / no audio: the estimated time passes anyway
      const arm = () => { clearTimeout(guard); guard = setTimeout(() => finish(true), clip.duration * 1000 * 2.5 + 3000); };
      const h = { stop: () => { finish(false); try { sy.cancel(); } catch { /* */ } }, pause: () => { h.pausedHere = true; clearTimeout(guard); sy.pause(); }, resume: () => { h.pausedHere = false; arm(); sy.resume(); }, position: () => 0 };
      this.cur = h;
      sy.cancel();
      sy.speak(u);
      arm();
    });
  }

  pause() { this.paused = true; this.cur?.pause(); }
  resume() { this.paused = false; this.cur?.resume(); }
  stop() { const c = this.cur; this.cur = null; c?.stop(); }
  destroy() { this.stop(); try { this.ctx?.close(); } catch { /* */ } this.ctx = null; }
}
