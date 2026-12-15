// Recording straight into the project: the screen (or a window), the camera, the microphone, or the
// screen with the camera in a round bubble. The result is a Blob (WebM, or MP4 where WebM cannot be
// recorded) the app adds to the media like any imported file.

export const RECORD_MODES = ['screen', 'camera', 'screenCamera', 'audio', 'photo', 'screenshot'];
/** The modes that take one still picture instead of recording. */
export const STILL_MODES = ['photo', 'screenshot'];

/** The container a recorder can write here, best first. */
export function recordingType(withVideo = true) {
  const types = withVideo
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];
  const MR = globalThis.MediaRecorder;
  return types.find((type) => MR?.isTypeSupported?.(type)) ?? '';
}

export const canRecord = () => Boolean(globalThis.MediaRecorder && globalThis.navigator?.mediaDevices);
export const canRecordScreen = () => canRecord() && typeof globalThis.navigator.mediaDevices.getDisplayMedia === 'function';

export class Recorder {
  constructor() {
    this.streams = [];
    this.chunks = [];
    this.recorder = null;
    this.preview = null; // MediaStream to show while recording
    this.onEnded = null; // called when the shared screen is stopped from the browser bar
    this.raf = 0;
    this.startedAt = 0;
  }

  /**
   * Asks for the devices of `mode` and readies the preview stream (the browser or OS shows its own
   * consent prompt). Options: mic (record the microphone with the screen), camera device id.
   */
  async open(mode, { mic = true, cameraId = '', micId = '' } = {}) {
    const md = globalThis.navigator.mediaDevices;
    const audio = mic ? (micId ? { deviceId: { exact: micId }, echoCancellation: true, noiseSuppression: true } : { echoCancellation: true, noiseSuppression: true }) : false;
    const camera = cameraId ? { deviceId: { exact: cameraId }, width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
    this.mode = mode;
    if (mode === 'audio') {
      this.preview = await md.getUserMedia({ audio: audio || true });
      this.streams.push(this.preview);
    } else if (mode === 'camera' || mode === 'photo') {
      this.preview = await md.getUserMedia({ video: camera, audio: mode === 'photo' ? false : audio });
      this.streams.push(this.preview);
    } else if (mode === 'screenshot') {
      this.preview = await md.getDisplayMedia({ video: true, audio: false });
      this.streams.push(this.preview);
      this.preview.getVideoTracks()[0]?.addEventListener('ended', () => this.onEnded?.());
    } else {
      const screen = await md.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
      this.streams.push(screen);
      const micStream = audio ? await md.getUserMedia({ audio }).catch(() => null) : null;
      if (micStream) this.streams.push(micStream);
      let video = screen;
      if (mode === 'screenCamera') {
        const cam = await md.getUserMedia({ video: camera }).catch(() => null);
        if (cam) { this.streams.push(cam); video = this.composite(screen, cam); }
      }
      this.preview = new MediaStream([...video.getVideoTracks(), ...this.mixAudio([screen, micStream].filter(Boolean))]);
      // Stopping the share from the OS bar ends the recording.
      screen.getVideoTracks()[0]?.addEventListener('ended', () => this.onEnded?.());
    }
    return this.preview;
  }

  /** Screen with the camera in a round bubble at the lower right, drawn on a canvas. */
  composite(screen, cam) {
    const doc = globalThis.document;
    const sv = doc.createElement('video');
    const cv = doc.createElement('video');
    for (const [v, s] of [[sv, screen], [cv, cam]]) { v.muted = true; v.srcObject = s; v.play().catch(() => {}); }
    const canvas = doc.createElement('canvas');
    const settings = screen.getVideoTracks()[0]?.getSettings() ?? {};
    canvas.width = settings.width || 1920;
    canvas.height = settings.height || 1080;
    const ctx = canvas.getContext('2d');
    const draw = () => {
      ctx.drawImage(sv, 0, 0, canvas.width, canvas.height);
      if (cv.videoWidth) {
        const d = Math.round(Math.min(canvas.width, canvas.height) * 0.28);
        const x = canvas.width - d - d * 0.15;
        const y = canvas.height - d - d * 0.15;
        const side = Math.min(cv.videoWidth, cv.videoHeight);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(cv, (cv.videoWidth - side) / 2, (cv.videoHeight - side) / 2, side, side, x, y, d, d);
        ctx.restore();
        ctx.lineWidth = Math.max(3, d * 0.025);
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.raf = requestAnimationFrame(draw);
    };
    draw();
    const out = canvas.captureStream(30);
    this.streams.push(out);
    return out;
  }

  /** One audio track from several streams (system sound and the microphone). */
  mixAudio(streams) {
    const tracks = streams.flatMap((s) => s.getAudioTracks());
    if (tracks.length <= 1) return tracks;
    this.audioContext = new AudioContext();
    const dest = this.audioContext.createMediaStreamDestination();
    for (const s of streams) if (s.getAudioTracks().length) this.audioContext.createMediaStreamSource(s).connect(dest);
    return dest.stream.getAudioTracks();
  }

  start() {
    const withVideo = this.preview.getVideoTracks().length > 0;
    const mimeType = recordingType(withVideo);
    this.chunks = [];
    this.recorder = new MediaRecorder(this.preview, mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : undefined);
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.start(1000);
    this.startedAt = performance.now();
  }

  get elapsed() { return this.recorder && this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0; }

  /** Stops and returns { blob, type, seconds }. */
  async stop() {
    const recorder = this.recorder;
    const seconds = this.elapsed;
    if (!recorder) { this.close(); return null; }
    if (recorder.state !== 'inactive') {
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.stop();
      await stopped;
    }
    const type = recorder.mimeType || this.chunks[0]?.type || 'video/webm';
    const blob = new Blob(this.chunks, { type });
    this.close();
    return { blob, type, seconds };
  }

  /** Lets go of every device. */
  close() {
    cancelAnimationFrame(this.raf);
    for (const s of this.streams) for (const track of s.getTracks()) track.stop();
    this.streams = [];
    this.audioContext?.close().catch(() => {});
    this.audioContext = null;
    this.recorder = null;
    this.preview = null;
  }
}

/** The file extension of a recorded MIME type. */
export const recordingExt = (type = '') => (type.includes('mp4') ? (type.startsWith('audio') ? 'm4a' : 'mp4') : type.startsWith('audio') ? (type.includes('ogg') ? 'ogg' : 'weba') : 'webm');
