// Review › Read Aloud (proof/speech.js) with the TTS engine (package tts): when Settings › Read
// Aloud picks the neural voice model and it is installed, each paragraph is synthesized and played here,
// and the word being read is reported by time (character offsets spread over the clip) so the
// canvas highlight keeps working. Otherwise null: speech.js keeps the system voices.
import { ttsSettings, resolveEngine, synthClip } from './tts.js';
import { ClipPlayer } from './player.js';

/** Word i starts at time duration × start_i / length (a good fit for evenly paced speech). */
export function wordTimes(text, duration) {
  const s = String(text || '');
  const out = [];
  for (const m of s.matchAll(/\S+/g)) out.push({ start: m.index, len: m[0].length, at: s.length ? (duration * m.index) / s.length : 0 });
  return out;
}

export async function neuralReader() {
  const s = ttsSettings();
  if (s.engine === 'system') return null;
  const eng = await resolveEngine(s);
  if (eng.engine !== 'neural' && eng.engine !== 'stub') return null;
  const player = new ClipPlayer({ volume: s.volume });
  return {
    engine: eng.engine,
    /** speak(seg, { onWord(start, len), onEnd(), onError(msg) }) → { pause, resume, stop } */
    speak(seg, { onWord, onEnd, onError } = {}) {
      let stopped = false, timer = null;
      player.paused = false;   // a new paragraph starts playing (after a skip while paused)
      const ctl = { pause: () => player.pause(), resume: () => player.resume(), stop: () => { stopped = true; clearInterval(timer); player.stop(); } };
      (async () => {
        try {
          const clip = await synthClip(seg.text, String(seg.lang || 'en').split('-')[0], s, 100, eng);
          if (stopped) return;
          const words = wordTimes(seg.text, clip.duration);
          let last = -1;
          timer = setInterval(() => {
            const pos = player.cur?.position?.() ?? 0;
            let i = last;
            while (i + 1 < words.length && words[i + 1].at <= pos) i++;
            if (i !== last && i >= 0) { last = i; onWord?.(words[i].start, words[i].len); }
          }, 40);
          if (words[0]) { last = 0; onWord?.(words[0].start, words[0].len); }
          const ok = await player.play(clip);
          clearInterval(timer);
          if (ok && !stopped) onEnd?.();
        } catch (e) { clearInterval(timer); if (!stopped) onError?.(String(e?.message || e)); }
      })();
      return ctl;
    },
    destroy() { player.destroy(); },
  };
}
