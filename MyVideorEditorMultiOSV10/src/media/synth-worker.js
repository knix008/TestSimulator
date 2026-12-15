// The synthesiser's worker: writes one library item's audio and hands the channels back (moved, not copied).
import { synthesize } from './synth-library.js';

self.onmessage = ({ data }) => {
  try {
    const audio = synthesize(data.kind, data.id);
    if (!audio) { self.postMessage({ seq: data.seq, channels: null }); return; }
    self.postMessage({ seq: data.seq, rate: audio.rate, channels: audio.channels }, audio.channels.map((ch) => ch.buffer));
  } catch (error) {
    self.postMessage({ seq: data.seq, error: String(error?.message ?? error) });
  }
};
