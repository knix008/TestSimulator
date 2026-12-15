// Live streaming. The desktop app hands the recorded stream to FFmpeg, which sends it to an RTMP
// server; both the app and the browser can send by WebRTC to a server that takes WHIP (RFC 9725).
// A service's key belongs to the user and is never written to a log or a message.
import { request } from '../platform/net.js';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';

export const LIVE_SERVICES = [
  { id: 'youtube', name: 'YouTube', kind: 'rtmp', server: 'rtmps://a.rtmps.youtube.com:443/live2' },
  { id: 'twitch', name: 'Twitch', kind: 'rtmp', server: 'rtmp://live.twitch.tv/app' },
  { id: 'facebook', name: 'Facebook', kind: 'rtmp', server: 'rtmps://live-api-s.facebook.com:443/rtmp' },
  { id: 'twitchWeb', name: 'Twitch (WebRTC)', kind: 'whip', server: 'https://g.webrtc.live-video.net:4443/v2/offer' },
  { id: 'rtmp', name: 'RTMP', kind: 'rtmp', server: '' },
  { id: 'whip', name: 'WHIP', kind: 'whip', server: '' },
];
export const LIVE_HEIGHTS = [360, 480, 720, 1080, 1440];
export const LIVE_KBPS = [1000, 2500, 4500, 6000, 9000];
/** What can be used here: a web page cannot speak RTMP. */
/** WebRTC is missing from some web views (Linux). */
const hasWebRtc = () => !globalThis.window || typeof globalThis.RTCPeerConnection === 'function';
export const liveServices = (desktop) => LIVE_SERVICES.filter((s) => (s.kind === 'whip' ? !desktop || hasWebRtc() : desktop));
export const liveService = (id) => LIVE_SERVICES.find((s) => s.id === id) ?? LIVE_SERVICES[0];

/** The address to send to: the server with the key as its last part. */
export function liveAddress(server, key) {
  const base = String(server).trim().replace(/\/+$/, '');
  if (!/^rtmps?:\/\/[^/\s]+/i.test(base)) throw new Error(t('live.badServer'));
  return key ? `${base}/${String(key).trim()}` : base;
}

/** FFmpeg's output options of a live stream (x264, AAC, FLV). */
export function liveOutput({ fps = 30, kbps = 4500, height = 720, filter = '' }, address) {
  const rate = Math.min(60, fps);
  return [
    '-vf', [filter, `scale=-2:'min(${height},ih)'`, `fps=${rate}`].filter(Boolean).join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
    '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-g', String(rate * 2), '-keyint_min', String(rate), '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2', '-flvflags', 'no_duration_filesize', '-f', 'flv', address,
  ];
}

/** The whole command for a stream fed through the standard input. Services want a sound track: silence where there is none. */
export const liveArgs = (options, address) => [
  '-fflags', '+genpts+nobuffer', '-thread_queue_size', '512', '-i', 'pipe:0',
  ...(options.sound ? ['-map', '0:v:0', '-map', '0:a:0'] : ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-map', '0:v:0', '-map', '1:a:0', '-shortest']),
  ...liveOutput(options, address),
];

export const hideKey = (text, key) => (key ? String(text).split(key).join('•••') : String(text));

/** The fastest format to make here that FFmpeg reads from a pipe. */
const feedType = (sound) => ['video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm'].map((x) => (sound && x.includes('codecs') ? `${x},opus` : x)).find((x) => MediaRecorder.isTypeSupported(x)) ?? '';
/** More than this waiting to be sent: the line is too slow. */
const BEHIND = 24e6;

/** Live through FFmpeg (desktop). `onState(state, detail)`: connecting · live · retrying · failed · ended. */
export class RtmpLive {
  constructor({ stream, server, key, custom = '', onState, retries = 3, ...options }) { Object.assign(this, { stream, key, custom, onState, retries, options: { ...options, sound: stream.getAudioTracks().length > 0 }, address: liveAddress(server, key), sent: 0, kbps: 0 }); }

  async start() {
    this.unlisten = await native.listen('ffmpeg-progress', (p) => {
      if (p.job !== this.job || this.over) return;
      const now = performance.now();
      if (this.mark && now > this.mark.at + 900) { this.kbps = Math.round(((p.size - this.mark.size) * 8) / (now - this.mark.at)); this.mark = { at: now, size: p.size }; }
      this.mark ??= { at: now, size: p.size };
      if (p.frame > 0) { this.tries = 0; this.onState('live', { kbps: this.kbps }); }
    });
    this.tries = 0;
    this.connect();
  }

  connect() {
    this.onState(this.tries ? 'retrying' : 'connecting', {});
    const job = `live${Date.now()}${Math.round(Math.random() * 1e6)}`;
    Object.assign(this, { job, mark: null, waiting: 0, queue: Promise.resolve() });
    const recorder = new MediaRecorder(this.stream, { mimeType: feedType(this.options.sound), videoBitsPerSecond: Math.max(8e6, this.options.kbps * 1600), audioBitsPerSecond: 160_000 });
    const runs = native.invoke('ffmpeg_run', { job, custom: this.custom, args: liveArgs(this.options, this.address) });
    let alive = true;
    recorder.ondataavailable = ({ data }) => {
      if (!alive || !data.size) return;
      this.waiting += data.size;
      if (this.waiting > BEHIND) { this.slow = true; native.invoke('ffmpeg_stop', { job, finish: false }); return; }
      this.queue = this.queue.then(async () => {
        if (alive) await native.invoke('ffmpeg_feed', new Uint8Array(await data.arrayBuffer()), { headers: { 'x-job': job } });
        this.waiting -= data.size;
      }).catch(() => {});
    };
    recorder.start(200);
    this.recorder = recorder;
    this.ended = runs.then(() => '', (error) => hideKey(native.errorText(error), this.key)).then((message) => {
      alive = false;
      if (recorder.state !== 'inactive') recorder.stop();
      if (this.over) return;
      if (this.tries < this.retries) { this.tries += 1; this.timer = setTimeout(() => { if (!this.over) this.connect(); }, 1500 * this.tries); this.onState('retrying', { message }); return; }
      this.over = true;
      this.unlisten?.();
      this.onState('failed', { message: this.slow ? t('live.slow') : message.split('\n').slice(-3).join('\n') });
    });
  }

  async stop() {
    this.over = true;
    clearTimeout(this.timer);
    if (this.recorder?.state !== 'inactive') await new Promise((resolve) => { this.recorder.onstop = resolve; this.recorder.stop(); });
    await this.queue;
    await native.invoke('ffmpeg_feed', new Uint8Array(0), { headers: { 'x-job': this.job } }).catch(() => {});
    // The end of the input ends the stream properly; a server that does not answer is left after a moment.
    await Promise.race([this.ended, new Promise((r) => setTimeout(r, 4000))]);
    await native.invoke('ffmpeg_stop', { job: this.job, finish: false }).catch(() => {});
    this.unlisten?.();
    this.onState('ended', {});
  }
}

/** Live by WebRTC, here and in the browser. */
export class WhipLive {
  constructor({ stream, server, key, onState, kbps = 4500, fps = 30, height = 720 }) { Object.assign(this, { stream, server: String(server).trim(), key, onState, kbps, fps, height }); }

  async start() {
    if (!/^https?:\/\/[^/\s]+/i.test(this.server)) throw new Error(t('live.badServer'));
    this.onState('connecting', {});
    const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
    this.pc = pc;
    for (const track of this.stream.getTracks()) {
      const shrink = track.kind === 'video' ? Math.max(1, (track.getSettings().height ?? this.height) / this.height) : 1;
      const line = pc.addTransceiver(track, { direction: 'sendonly', streams: [this.stream], ...(track.kind === 'video' ? { sendEncodings: [{ maxBitrate: this.kbps * 1000, maxFramerate: Math.min(60, this.fps), scaleResolutionDownBy: shrink }] } : {}) });
      const codecs = RTCRtpSender.getCapabilities(track.kind)?.codecs ?? [];
      // Servers pass the picture on as it comes: H.264 plays everywhere.
      if (track.kind === 'video') line.setCodecPreferences?.([...codecs].sort((a, b) => Number(/h264/i.test(b.mimeType)) - Number(/h264/i.test(a.mimeType))));
    }
    pc.onconnectionstatechange = () => {
      if (this.over) return;
      if (pc.connectionState === 'connected') this.onState('live', { kbps: 0 });
      if (pc.connectionState === 'failed') { this.close(); this.onState('failed', { message: t('live.lost') }); }
    };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((resolve) => { if (pc.iceGatheringState === 'complete') { resolve(); return; } pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); }; setTimeout(resolve, 2500); });
      const answer = await request({ method: 'POST', url: this.server, headers: { 'Content-Type': 'application/sdp', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) }, body: pc.localDescription.sdp });
      if (!answer.ok) throw new Error(answer.status === 401 || answer.status === 403 ? t('live.badKey') : t('net.status', { status: answer.status }));
      const place = answer.headers.location ?? answer.headers.Location;
      this.session = place ? new URL(place, this.server).href : '';
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.text() });
    } catch (error) { this.close(); throw error; }
    let last = 0;
    this.timer = setInterval(async () => {
      if (pc.connectionState !== 'connected') return;
      const sent = [...(await pc.getStats()).values()].filter((s) => s.type === 'outbound-rtp').reduce((sum, s) => sum + s.bytesSent, 0);
      if (last && !this.over) this.onState('live', { kbps: Math.round(((sent - last) * 8) / 1000) });
      last = sent;
    }, 1000);
  }

  close() { this.over = true; clearInterval(this.timer); this.pc?.close(); }

  async stop() {
    if (this.over) return;
    this.close();
    if (this.session) await request({ method: 'DELETE', url: this.session, headers: this.key ? { Authorization: `Bearer ${this.key}` } : {} }, { timeout: 5 }).catch(() => {});
    this.onState('ended', {});
  }
}

export const liveFor = (kind, options) => (kind === 'whip' ? new WhipLive(options) : new RtmpLive(options));
