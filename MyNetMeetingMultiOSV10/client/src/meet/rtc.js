// The media between the people of a meeting: one RTCPeerConnection to each other person (a full
// mesh), negotiated with the "perfect negotiation" pattern over the server's `signal` relay. Media is
// encrypted end to end between the two computers (DTLS-SRTP); the server only passes the signals on.
//
// What this side sends lives in streams whose ids the others learn from the meeting state:
// `camera` (microphone + camera), `screen` (the shared screen and its sound) and, on the window that
// is the meeting's phone bridge, `phone` (the callers' sound). Turning the camera
// off or changing a device replaces a track in place; starting or stopping a share adds or removes
// tracks (a renegotiation).

const BITRATES = { low: 350_000, normal: 1_200_000, high: 2_500_000 };
const SCREEN_BITRATE = 2_500_000;

export class Mesh {
  constructor({ send, onChange, iceServers = [] }) {
    this.send = send;
    this.onChange = onChange;
    this.iceServers = iceServers;
    this.myId = 0;
    this.peers = new Map();
    this.camera = new MediaStream();
    this.screen = new MediaStream();
    this.phone = new MediaStream();
    this.tracks = { audio: null, video: null, screenVideo: null, screenAudio: null, phone: null };
    this.quality = 'normal';
    this.statsTimer = 0;
    this.stats = new Map();
    // An encrypted meeting: a data channel to each person (for the meeting key) and one certificate
    // for every connection, so everyone sees the same fingerprint of this computer.
    this.dataChannel = false;
    this.onData = null;
    this.certificate = null;
    globalThis.RTCPeerConnection?.generateCertificate?.({ name: 'ECDSA', namedCurve: 'P-256' }).then((c) => { this.certificate = c; }, () => {});
  }

  /** Sends a text to one person over the data channel (false when it is not open). */
  sendData(id, text) {
    const dc = this.peers.get(id)?.dc;
    if (dc?.readyState !== 'open') return false;
    dc.send(text);
    return true;
  }

  /** The certificate fingerprints of this computer and of everyone it is connected to. */
  fingerprints(parse) {
    const out = [];
    for (const { pc } of this.peers.values()) {
      out.push(...parse(pc.localDescription?.sdp), ...parse(pc.remoteDescription?.sdp));
    }
    return out;
  }

  setIce(list) { this.iceServers = list; }

  /** The tracks this side sends (null for none). */
  setTrack(slot, track) {
    const old = this.tracks[slot];
    if (old === track) return;
    this.tracks[slot] = track;
    const stream = this.streamOf(slot);
    if (old) stream.removeTrack(old);
    if (track) stream.addTrack(track);
    for (const peer of this.peers.values()) this.syncSender(peer, slot);
  }

  streamOf(slot) { return slot.startsWith('screen') ? this.screen : slot === 'phone' ? this.phone : this.camera; }

  syncSender(peer, slot) {
    const track = this.tracks[slot];
    const sender = peer.senders[slot];
    const stream = this.streamOf(slot);
    try {
      if (sender && track) sender.replaceTrack(track).catch(() => {});
      else if (sender && !track) {
        // The camera's senders stay (a null track, no renegotiation); a share's and the callers' go.
        if (slot.startsWith('screen') || slot === 'phone') { peer.pc.removeTrack(sender); delete peer.senders[slot]; } else sender.replaceTrack(null).catch(() => {});
      } else if (!sender && track) {
        peer.senders[slot] = peer.pc.addTrack(track, stream);
        this.limit(peer, slot);
      }
    } catch { /* the connection is closing */ }
  }

  limit(peer, slot) {
    const sender = peer.senders[slot];
    if (!sender?.track || sender.track.kind !== 'video') return;
    const params = sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    const share = Math.max(1, this.peers.size);
    const max = slot === 'screenVideo' ? SCREEN_BITRATE : Math.max(150_000, Math.round((BITRATES[this.quality] ?? BITRATES.normal) / Math.sqrt(share)));
    params.encodings[0].maxBitrate = max;
    sender.setParameters(params).catch(() => {});
  }

  setQuality(quality) {
    this.quality = quality;
    for (const peer of this.peers.values()) { this.limit(peer, 'video'); this.limit(peer, 'screenVideo'); }
  }

  /** A connection to `id` (made when someone is known; both sides make theirs). */
  ensure(id) {
    if (this.peers.has(id) || id === this.myId) return this.peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: 'max-bundle', ...(this.certificate ? { certificates: [this.certificate] } : {}) });
    const peer = { id, pc, polite: this.myId > id, makingOffer: false, ignoreOffer: false, senders: {}, streams: new Map(), state: 'new', pending: [], queue: Promise.resolve(), dc: null };
    this.peers.set(id, peer);
    if (this.dataChannel) {
      // One side opens the channel and the other is offered it: both opening at once makes the two
      // offers collide, and rolling back the first offer that carried a channel closes it.
      const bind = (dc) => {
        peer.dc = dc;
        dc.onopen = () => this.onData?.(id, null);
        dc.onmessage = (event) => { if (typeof event.data === 'string') this.onData?.(id, event.data); };
        if (dc.readyState === 'open') this.onData?.(id, null);
      };
      if (peer.polite) pc.ondatachannel = (event) => { if (event.channel.label === 'e2ee') bind(event.channel); };
      else bind(pc.createDataChannel('e2ee'));
    }
    pc.onnegotiationneeded = () => this.offer(peer);
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.send(id, { candidate }); };
    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      peer.streams.set(stream.id, stream);
      stream.onremovetrack = () => { if (!stream.getTracks().length) peer.streams.delete(stream.id); this.onChange(id); };
      event.track.onunmute = () => this.onChange(id);
      event.track.onmute = () => this.onChange(id);
      event.track.onended = () => this.onChange(id);
      this.onChange(id);
    };
    pc.onconnectionstatechange = () => {
      peer.state = pc.connectionState;
      if (pc.connectionState === 'failed') pc.restartIce?.();
      this.onChange(id);
    };
    // When nothing is sent yet, ask to receive anyway, so a listener still hears and sees the others.
    const any = Object.values(this.tracks).some(Boolean);
    for (const slot of ['audio', 'video', 'screenVideo', 'screenAudio', 'phone']) if (this.tracks[slot]) this.syncSender(peer, slot);
    if (!any && !peer.polite) { pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' }); }
    for (const p of this.peers.values()) { this.limit(p, 'video'); }
    return peer;
  }

  /** An offer from this side (a track came or went, or a lost negotiation is made good). */
  async offer(peer) {
    const { pc } = peer;
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      this.send(peer.id, { description: pc.localDescription });
    } catch { /* a newer negotiation follows */ } finally {
      peer.makingOffer = false;
    }
  }

  /** A signal from another person. One at a time per connection: the negotiation's checks
   *  (making an offer? stable?) must see the state the previous message left. */
  signal(from, data) {
    const peer = this.ensure(from);
    if (!peer) return Promise.resolve();
    peer.queue = peer.queue.then(() => this.handle(peer, data));
    return peer.queue;
  }

  async handle(peer, data) {
    const from = peer.id;
    const { pc } = peer;
    if (pc.signalingState === 'closed') return;
    try {
      if (data?.description) {
        const description = data.description;
        const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(description);
        for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          this.send(from, { description: pc.localDescription });
        }
      } else if (data?.candidate) {
        if (!pc.remoteDescription) { peer.pending.push(data.candidate); return; }
        try { await pc.addIceCandidate(data.candidate); } catch (error) { if (!peer.ignoreOffer) throw error; }
      }
    } catch { /* a stale description; the next one fixes it */ }
  }

  drop(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    try { peer.pc.close(); } catch { /* closed */ }
    this.stats.delete(id);
    this.onChange(id);
  }

  /** A person's stream by its id (the one the meeting state names), or their first stream. */
  stream(id, streamId, { fallback = false } = {}) {
    const peer = this.peers.get(id);
    if (!peer) return null;
    if (streamId && peer.streams.has(streamId)) return peer.streams.get(streamId);
    return fallback ? [...peer.streams.values()][0] ?? null : null;
  }

  connected(id) { return this.peers.get(id)?.state ?? 'new'; }

  closeAll() {
    for (const id of [...this.peers.keys()]) this.drop(id);
    clearInterval(this.statsTimer);
    this.statsTimer = 0;
  }

  /** A track this side has that the connection does not send (its answer was lost in a crossing of
   *  offers): this side offers again. Checked every two seconds on stable, connected links. */
  heal(peer) {
    const { pc } = peer;
    if (pc.signalingState !== 'stable' || pc.connectionState !== 'connected' || peer.makingOffer) return;
    const unsent = pc.getTransceivers().some((t) => t.sender.track && t.direction !== 'inactive' && !(t.currentDirection ?? '').includes('send'));
    if (unsent) this.offer(peer);
  }

  /** Every two seconds: per person, what comes and goes, the round trip and the losses. */
  startStats(onStats) {
    clearInterval(this.statsTimer);
    const last = new Map();
    this.statsTimer = setInterval(async () => {
      const all = [];
      for (const [id, peer] of this.peers) {
        this.heal(peer);
        let report;
        try { report = await peer.pc.getStats(); } catch { continue; }
        const s = { id, rtt: 0, inBytes: 0, outBytes: 0, lost: 0, received: 0, fps: 0, width: 0, height: 0, jitter: 0, codec: '' };
        report.forEach((r) => {
          if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') { s.rtt = Math.round((r.currentRoundTripTime ?? 0) * 1000); s.local = r.localCandidateId; }
          if (r.type === 'inbound-rtp') {
            s.inBytes += r.bytesReceived ?? 0;
            s.lost += r.packetsLost ?? 0;
            s.received += r.packetsReceived ?? 0;
            if (r.kind === 'video') { s.fps = Math.max(s.fps, r.framesPerSecond ?? 0); s.width = Math.max(s.width, r.frameWidth ?? 0); s.height = Math.max(s.height, r.frameHeight ?? 0); }
            if (r.kind === 'audio') s.jitter = Math.round((r.jitter ?? 0) * 1000);
          }
          if (r.type === 'outbound-rtp') s.outBytes += r.bytesSent ?? 0;
        });
        const before = last.get(id);
        const now = performance.now();
        s.inRate = before ? Math.max(0, ((s.inBytes - before.inBytes) * 8) / ((now - before.at) / 1000)) : 0;
        s.outRate = before ? Math.max(0, ((s.outBytes - before.outBytes) * 8) / ((now - before.at) / 1000)) : 0;
        const lostNow = before ? s.lost - before.lost : 0;
        const gotNow = before ? s.received - before.received : 0;
        s.loss = gotNow + lostNow > 0 ? Math.max(0, lostNow / (gotNow + lostNow)) : 0;
        last.set(id, { inBytes: s.inBytes, outBytes: s.outBytes, lost: s.lost, received: s.received, at: now });
        s.quality = quality(s);
        this.stats.set(id, s);
        all.push(s);
      }
      onStats(all);
    }, 2000);
  }
}

/** 3 good, 2 fair, 1 poor: from the round trip and the losses. */
export function quality({ rtt = 0, loss = 0 }) {
  if (rtt > 400 || loss > 0.08) return 1;
  if (rtt > 180 || loss > 0.02) return 2;
  return 3;
}

/** The ICE servers: the meeting server's own STUN (same port, UDP) and those its admin added. */
export function iceServersOf(welcome, hostName, port = 47800) {
  const list = [];
  if (welcome?.stun !== false && hostName) {
    const h = hostName.includes(':') && !hostName.startsWith('[') ? `[${hostName}]` : hostName;
    list.push({ urls: `stun:${h}:${port}` });
  }
  for (const s of welcome?.ice ?? []) {
    if (typeof s === 'string') list.push({ urls: s });
    else if (s?.urls) list.push(s);
  }
  return list;
}
