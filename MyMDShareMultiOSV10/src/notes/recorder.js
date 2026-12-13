// The audio recorder: records from the microphone and gives the recording as bytes (WebM, or WAV
// made from the decoded recording), to be saved as an attachment and embedded in the note.

export const canRecord = () => typeof globalThis.MediaRecorder === 'function' && Boolean(globalThis.navigator?.mediaDevices?.getUserMedia);

export class AudioRecorder {
  constructor() {
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
    this.started = 0;
  }

  get recording() { return Boolean(this.recorder); }
  get seconds() { return this.recorder ? Math.floor((Date.now() - this.started) / 1000) : 0; }

  async start() {
    if (this.recorder) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
    this.recorder = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.chunks = [];
    this.recorder.ondataavailable = (e) => { if (e.data?.size) this.chunks.push(e.data); };
    this.recorder.start();
    this.started = Date.now();
  }

  /** Stops: { bytes, extension } in the format asked for ('webm' or 'wav'). */
  async stop(format = 'webm') {
    const recorder = this.recorder;
    if (!recorder) return null;
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.stop();
    await done;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.recorder = null;
    this.stream = null;
    const blob = new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' });
    this.chunks = [];
    if (format === 'wav') return { bytes: await toWav(blob), extension: 'wav' };
    const extension = /ogg/.test(blob.type) ? 'ogg' : /mp4/.test(blob.type) ? 'm4a' : 'webm';
    return { bytes: new Uint8Array(await blob.arrayBuffer()), extension };
  }

  cancel() {
    try { this.recorder?.stop(); } catch { /* already stopped */ }
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
  }
}

/** 16-bit PCM WAV of a recording (decoded by the browser). */
export async function toWav(blob) {
  const context = new (globalThis.AudioContext ?? globalThis.webkitAudioContext)();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    return encodeWav(audio);
  } finally {
    context.close?.();
  }
}

export function encodeWav(audio) {
  const channels = Math.min(2, audio.numberOfChannels);
  const rate = audio.sampleRate;
  const frames = audio.length;
  const bytes = new Uint8Array(44 + frames * channels * 2);
  const view = new DataView(bytes.buffer);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + frames * channels * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, frames * channels * 2, true);
  const data = [...Array(channels).keys()].map((c) => audio.getChannelData(c));
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      at += 2;
    }
  }
  return bytes;
}
