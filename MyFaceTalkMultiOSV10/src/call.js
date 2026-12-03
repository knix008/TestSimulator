// The media half of a call, in the main page: camera/microphone, the RTP/SRTP connection, mute,
// camera and screen sharing. Call control (ring, accept, SDP exchange, hang up) goes through the core.
//
// No ICE servers are configured, so only this computer's own (internal-network) addresses are offered:
// the media flows directly between the two computers and nothing outside is contacted.

import { audioConstraints, videoConstraints, withMicGain } from "./media-settings.js";

const RTC_CONFIG = { iceServers: [], bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" };
const ICE_WAIT_MS = 2500;
// The internal network has bandwidth to spare: start video at 2.5 Mbps (WebRTC would start near
// 300 kbps and take many seconds to reach HD) and allow up to 6 Mbps.
const START_KBPS = 2500;
const MAX_KBPS = 6000;

/** Adds the start/max bitrate to every video codec in the SDP we send, so the other side's sender uses it. */
export function lanBitrate(sdp) {
  const lines = sdp.split("\r\n");
  let video = false;
  const codecs = new Set();
  for (const line of lines) {
    if (line.startsWith("m=")) video = line.startsWith("m=video");
    const m = video && /^a=rtpmap:(\d+) (VP8|VP9|H264|AV1)\//i.exec(line);
    if (m) codecs.add(m[1]);
  }
  const extra = `x-google-start-bitrate=${START_KBPS};x-google-max-bitrate=${MAX_KBPS};x-google-min-bitrate=300`;
  const out = [];
  const seen = new Set();
  for (const line of lines) {
    const f = /^a=fmtp:(\d+) (.*)$/.exec(line);
    if (f && codecs.has(f[1])) {
      seen.add(f[1]);
      out.push(f[2].includes("x-google-start-bitrate") ? line : `a=fmtp:${f[1]} ${f[2]};${extra}`);
      continue;
    }
    out.push(line);
    const r = /^a=rtpmap:(\d+) /.exec(line);
    if (r && codecs.has(r[1]) && !lines.some((l) => l.startsWith(`a=fmtp:${r[1]} `))) out.push(`a=fmtp:${r[1]} ${extra}`);
  }
  return out.join("\r\n");
}

async function raiseSenderBitrate(pc) {
  for (const tr of pc.getTransceivers()) {
    if (tr.receiver.track.kind !== "video" || !tr.sender) continue;
    const params = tr.sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    params.encodings[0].maxBitrate = MAX_KBPS * 1000;
    params.degradationPreference = "balanced";
    await tr.sender.setParameters(params).catch(() => {});
  }
}

/** Resolves when ICE gathering finishes (all host candidates are in the SDP), or after a short wait. */
function gathered(pc) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = setTimeout(done, ICE_WAIT_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

export class CallMedia {
  /**
   * @param client CoreClient
   * @param settings () => current settings (device choices)
   * @param onChange () => void, whenever anything shown on the call screen changes
   * @param onNotice (key) => void, for problems the user should hear about
   */
  constructor(client, settings, onChange, onNotice) {
    this.client = client;
    this.settings = settings;
    this.onChange = onChange;
    this.onNotice = onNotice;
    this.reset();
  }

  reset() {
    this.callId = null;
    this.pc = null;
    this.local = null;
    this.remote = new MediaStream();
    this.preparing = null;
    this.offered = false;
    this.answered = false;
    this.mic = true;
    this.cam = false;
    this.sharing = false;
    this.screenTrack = null;
    this.peerMic = true;
    this.peerCam = false;
    /** The other side records the call. */
    this.peerRec = false;
    this.remoteVideoLive = false;
    this.connection = "new";
  }

  /** Every call event from the core comes here. */
  async handleCall(call) {
    if (!call) return;
    if (call.state === "ended") {
      if (call.id === this.callId) this.cleanup();
      return;
    }
    if (this.callId && this.callId !== call.id) this.cleanup();
    if (!this.callId) {
      this.callId = call.id;
      this.peerCam = !!call.peerVideo;
    }
    if (call.dir === "out") {
      if (call.state === "calling" && !this.preparing) this.prepare(call.video);
      if (call.state === "connecting") {
        this.peerCam = !!call.peerVideo;
        if (!this.offered) {
          this.offered = true;
          this.offer(call).catch((e) => this.fail(e));
        }
      }
    } else if (call.state === "connecting" && !this.preparing) {
      this.prepare(call.video);
    }
    if (call.state === "active") this.sendState();
    this.onChange();
  }

  /** Opens the microphone (and camera for video). Falls back to voice only, then to listening only. */
  prepare(video) {
    this.preparing = (async () => {
      const s = this.settings();
      const audio = audioConstraints(s);
      const cam = videoConstraints(s);
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio, video: video ? cam : false });
      } catch {
        if (video) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio });
            this.onNotice("noCamera");
          } catch {
            /* fall through */
          }
        }
      }
      if (!stream) {
        try {
          stream = video ? await navigator.mediaDevices.getUserMedia({ video: cam }) : null;
        } catch {
          stream = null;
        }
        this.onNotice("noMedia");
      }
      // The sound goes out through the microphone sensitivity (gain) from the settings.
      this.mixer = stream ? withMicGain(stream, s.micLevel ?? 50) : null;
      this.local = this.mixer?.stream ?? new MediaStream();
      this.mic = this.local.getAudioTracks().length > 0;
      this.cam = this.local.getVideoTracks().length > 0;
      this.onChange();
      return this.local;
    })();
    return this.preparing;
  }

  newConnection() {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pc.ontrack = (e) => {
      if (!this.remote.getTracks().includes(e.track)) this.remote.addTrack(e.track);
      if (e.track.kind === "video") {
        const update = () => {
          this.remoteVideoLive = !e.track.muted && e.track.readyState === "live";
          this.onChange();
        };
        e.track.onmute = update;
        e.track.onunmute = update;
        e.track.onended = update;
        update();
      }
      this.onChange();
    };
    pc.onconnectionstatechange = () => {
      this.connection = pc.connectionState;
      if (pc.connectionState === "failed" && this.callId) {
        this.onNotice("result_failed");
        this.client.op("call.hangup", { id: this.callId }).catch(() => {});
      }
      this.onChange();
    };
    this.pc = pc;
    return pc;
  }

  async attachLocal(pc) {
    const local = await this.preparing;
    const audio = local?.getAudioTracks()[0] ?? null;
    const video = this.screenTrack ?? local?.getVideoTracks()[0] ?? null;
    for (const tr of pc.getTransceivers()) {
      const kind = tr.receiver.track.kind;
      tr.direction = "sendrecv";
      await tr.sender.replaceTrack(kind === "audio" ? audio : video);
      if (kind === "video" && local) tr.sender.setStreams?.(local);
      if (kind === "audio" && local) tr.sender.setStreams?.(local);
    }
  }

  /** Caller: SETUP with our offer; the answer comes back in the response. */
  async offer(call) {
    if (!this.preparing) this.prepare(call.video);
    const pc = this.newConnection();
    pc.addTransceiver("audio", { direction: "sendrecv" });
    pc.addTransceiver("video", { direction: "sendrecv" });
    await this.attachLocal(pc);
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (this.pc !== pc) return;
    const { sdp } = await this.client.op("call.setup", { id: call.id, sdp: lanBitrate(pc.localDescription.sdp) });
    if (this.pc !== pc) return;
    await pc.setRemoteDescription({ type: "answer", sdp });
    await raiseSenderBitrate(pc);
    this.sendState();
  }

  /** Callee: the caller's SETUP arrived; answer it. */
  async handleSetup({ id, sdp }) {
    if (id !== this.callId || this.answered) return;
    this.answered = true;
    try {
      if (!this.preparing) this.prepare(false);
      const pc = this.newConnection();
      await pc.setRemoteDescription({ type: "offer", sdp });
      await this.attachLocal(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (this.pc !== pc) return;
      await this.client.op("call.answer", { id, sdp: lanBitrate(pc.localDescription.sdp) });
      await raiseSenderBitrate(pc);
      this.sendState();
    } catch (e) {
      this.fail(e);
    }
  }

  handleParam({ id, params }) {
    if (id !== this.callId || !params) return;
    if ("mic" in params) this.peerMic = !!params.mic;
    if ("cam" in params) this.peerCam = !!params.cam;
    if ("rec" in params) this.peerRec = !!params.rec;
    this.onChange();
  }

  sendState() {
    if (!this.callId) return;
    this.client.op("call.param", { id: this.callId, params: { mic: this.mic, cam: this.cam || this.sharing } }).catch(() => {});
  }

  fail(error) {
    console.error(error);
    this.onNotice("result_failed");
    if (this.callId) this.client.op("call.hangup", { id: this.callId }).catch(() => {});
  }

  videoSender() {
    return this.pc?.getTransceivers().find((tr) => tr.receiver.track.kind === "video")?.sender ?? null;
  }

  toggleMic() {
    const track = this.local?.getAudioTracks()[0];
    if (!track) return this.onNotice("noMedia");
    track.enabled = !track.enabled;
    this.mic = track.enabled;
    this.sendState();
    this.onChange();
  }

  async toggleCam() {
    if (this.cam) {
      for (const track of this.local?.getVideoTracks() ?? []) {
        track.stop();
        this.local.removeTrack(track);
      }
      this.cam = false;
      if (!this.sharing) await this.videoSender()?.replaceTrack(null);
    } else {
      const s = this.settings();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(s) });
        const track = stream.getVideoTracks()[0];
        this.local ??= new MediaStream();
        this.local.addTrack(track);
        this.cam = true;
        if (!this.sharing) await this.videoSender()?.replaceTrack(track);
      } catch {
        this.onNotice("noCamera");
      }
    }
    this.sendState();
    this.onChange();
  }

  async toggleShare() {
    if (this.sharing) return this.stopShare();
    if (!navigator.mediaDevices.getDisplayMedia) return;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
      const track = stream.getVideoTracks()[0];
      track.onended = () => this.stopShare();
      this.screenTrack = track;
      this.sharing = true;
      await this.videoSender()?.replaceTrack(track);
    } catch {
      return;
    }
    this.sendState();
    this.onChange();
  }

  async stopShare() {
    this.screenTrack?.stop();
    this.screenTrack = null;
    this.sharing = false;
    await this.videoSender()?.replaceTrack(this.local?.getVideoTracks()[0] ?? null);
    this.sendState();
    this.onChange();
  }

  /** What the local preview shows: the shared screen or the camera. */
  previewStream() {
    if (this.screenTrack) return new MediaStream([this.screenTrack]);
    return this.local;
  }

  cleanup() {
    try {
      this.pc?.close();
    } catch {
      /* closed */
    }
    for (const track of this.local?.getTracks() ?? []) track.stop();
    this.mixer?.stop();
    this.screenTrack?.stop();
    for (const track of this.remote.getTracks()) track.stop();
    this.reset();
    this.onChange();
  }
}
