// Camera and microphone settings shared by calls (call.js) and the device test (settings › devices):
// which device, the camera resolution, and the microphone sensitivity (a gain on the sound sent).

export const RESOLUTIONS = {
  "360p": [640, 360],
  "480p": [640, 480],
  "720p": [1280, 720],
  "1080p": [1920, 1080],
};

export function videoConstraints(settings) {
  const [width, height] = RESOLUTIONS[settings.cameraResolution] ?? RESOLUTIONS["720p"];
  return { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30 }, ...(settings.camera ? { deviceId: { ideal: settings.camera } } : {}) };
}

export function audioConstraints(settings) {
  return { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(settings.microphone ? { deviceId: { ideal: settings.microphone } } : {}) };
}

/**
 * Microphone sensitivity: the stream's sound goes through a gain (0–200 %). Returns the stream to use
 * (processed sound + the same video), `setGain` to change it live, and `stop` to release everything.
 */
/** Sensitivity 0–100 → gain: 50 leaves the microphone as it is, 100 doubles it, 0 silences it. */
const levelGain = (level) => Math.max(0, Math.min(100, level)) / 50;

export function withMicGain(stream, level = 50) {
  const audio = stream.getAudioTracks()[0];
  if (!audio) return { stream, setGain() {}, stop: () => stream.getTracks().forEach((t) => t.stop()) };
  const ac = new AudioContext();
  const source = ac.createMediaStreamSource(new MediaStream([audio]));
  const gain = ac.createGain();
  gain.gain.value = levelGain(level);
  const out = ac.createMediaStreamDestination();
  source.connect(gain).connect(out);
  if (ac.state === "suspended") ac.resume().catch(() => {});
  const processed = new MediaStream([out.stream.getAudioTracks()[0], ...stream.getVideoTracks()]);
  return {
    stream: processed,
    setGain: (l) => (gain.gain.value = levelGain(l)),
    stop() {
      for (const t of [...stream.getTracks(), ...processed.getTracks()]) t.stop();
      ac.close().catch(() => {});
    },
  };
}
