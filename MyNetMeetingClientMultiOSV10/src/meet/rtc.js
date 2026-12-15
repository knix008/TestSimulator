// The media between the people of a meeting: one RTCPeerConnection to each other person (a full
// mesh), negotiated with the "perfect negotiation" pattern over the server's `signal` relay. Media is
// encrypted end to end between the two computers (DTLS-SRTP); the server only passes the signals on.
//
// What this side sends lives in streams whose ids the others learn from the meeting state:
// `camera` (microphone + camera), `screen` (the shared screen and its sound) and, on the window that
// is the meeting's phone bridge, `phone` (the callers' sound). Turning the camera
// off or changing a device replaces a track in place; starting or stopping a share adds or removes
// tracks (a renegotiation).
//
// A large meeting (the meeting's `sfu`) sends its media through the server instead: one connection
// to the server's media router, which forwards each person's streams to the others. Each person
// still has an entry in `peers` (with no connection of its own) holding the streams that came from
// them, so the rest of the window sees no difference.

import { heard, sent } from './sdp.js';

const BITRATES = { low: 350_000, normal: 1_200_000, high: 2_500_000 };
const SCREEN_BITRATE = 2_500_000;
/** Original sound: one channel, or both. Speech is left to the browser. */
const MUSIC_BITRATE = { mono: 96_000, stereo: 192_000 };

/**
 * The layers a camera is sent in through the router (simulcast): about 180 and 360 lines besides
 * the whole picture, smallest first. The router sends each viewer the one its tile and connection
 * take. A layer that would be as large as the next one is off. `height`: the camera's shorter side.
 */
export function cameraLayers(height, max) {
  const h = height > 0 ? height : 720;
  const low = Math.max(1, Math.round(h / 180));
  const mid = Math.max(1, Math.round(h / 360));
  return [
    { rid: 'l', active: low > 1, scaleResolutionDownBy: low, maxBitrate: Math.min(150_000, Math.round(max * 0.4)) },
    { rid: 'm', active: mid > 1 && mid < low, scaleResolutionDownBy: mid, maxBitrate: Math.min(500_000, Math.round(max * 0.5)) },
    { rid: 'h', active: true, scaleResolutionDownBy: 1, maxBitrate: max },
  ];
}

/** How many lines a picture needs in a box of this size (a tile cuts a picture to fill it). */
export const linesFor = (width, height, dpr = 1) => Math.round(Math.max(height, (width * 9) / 16) * dpr);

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
    /** How this side's sound goes: speech, or music (original sound), in stereo if asked. */
    this.sound = { music: false, stereo: false };
    this.statsTimer = 0;
    this.stats = new Map();
    // An encrypted meeting: a data channel to each person (for the meeting key) and one certificate
    // for every connection, so everyone sees the same fingerprint of this computer.
    this.dataChannel = false;
    this.onData = null;
    this.certificate = null;
    // The media router: on when the meeting says so; `sendSfu` carries its signals.
    this.sfuOn = false;
    this.receiveOnly = false;
    this.sfu = null;
    this.sendSfu = null;
    this.owners = new Map();
    this.sfuRetry = 0;
    // The server takes a camera in layers; what this window shows, told to the router.
    this.layers = false;
    this.viewTimer = 0;
    this.viewSent = '';
    this.alsoShown = null;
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
    for (const { pc } of this.links()) {
      out.push(...parse(pc.localDescription?.sdp), ...parse(pc.remoteDescription?.sdp));
    }
    return out;
  }

  setIce(list) { this.iceServers = list; }

  /** The connections that carry media: one per person, or the one to the router. */
  links() { return this.sfuOn ? (this.sfu ? [this.sfu] : []) : [...this.peers.values()]; }

  /** Through the router or not: every connection is made anew. */
  setSfu(on) {
    on = Boolean(on);
    if (on === this.sfuOn) return;
    const ids = [...this.peers.keys()];
    this.closeLinks();
    this.sfuOn = on;
    for (const id of ids) this.ensure(id);
    if (on) this.openSfu();
  }

  closeLinks() {
    clearTimeout(this.sfuRetry);
    clearInterval(this.viewTimer);
    this.viewTimer = 0;
    if (this.sfu) { try { this.sfu.pc.close(); } catch { /* closed */ } this.sfu = null; }
    for (const peer of this.peers.values()) { clearTimeout(peer.resend); try { peer.pc?.close(); } catch { /* closed */ } }
    this.peers.clear();
    this.owners.clear();
  }

  /** The connection to the router (made again a moment after it fails). */
  openSfu() {
    if (!this.sfuOn || this.sfu) return;
    const link = this.makeLink(0, true);
    this.sfu = link;
    this.viewSent = '';
    if (this.layers && !this.viewTimer) this.viewTimer = setInterval(() => this.tellView(), 400);
    const any = Object.values(this.tracks).some(Boolean);
    for (const slot of ['audio', 'video', 'screenVideo', 'screenAudio', 'phone']) if (this.tracks[slot]) this.syncSender(link, slot);
    // An offer needs a line: one that only receives when nothing is sent yet.
    if (!any) link.pc.addTransceiver('audio', { direction: 'recvonly' });
  }

  /** Tells the router how large this window shows each person's picture (when that changed): every
   *  video on the page, and what a recording or the room systems' picture draws (`alsoShown`). */
  tellView() {
    if (this.sfu?.pc.connectionState !== 'connected') return;
    const view = {};
    for (const peer of this.peers.values()) for (const [id, stream] of peer.streams) if (stream.getVideoTracks().length) view[id] = 0;
    const pip = document.pictureInPictureElement;
    const dpr = globalThis.devicePixelRatio || 1;
    const need = (id, lines) => { if (id in view) view[id] = Math.max(view[id], lines); };
    for (const v of document.querySelectorAll('video')) {
      if (!v.srcObject) continue;
      if (v === pip) need(v.srcObject.id, 400);
      // A minimized window shows nothing.
      if (!document.hidden) need(v.srcObject.id, linesFor(v.clientWidth, v.clientHeight, dpr));
    }
    for (const [id, lines] of this.alsoShown?.() ?? []) need(id, Math.round(lines));
    const text = JSON.stringify(view);
    if (text === this.viewSent) return;
    this.viewSent = text;
    this.sendSfu?.({ view });
  }

  /** A signal from the router, with whose streams it carries. */
  sfuSignal(data, owners) {
    for (const [stream, id] of Object.entries(owners ?? {})) this.owners.set(stream, Number(id));
    if (data?.closed) { this.restartSfu(); return Promise.resolve(); }
    const link = this.sfu;
    if (!link) return Promise.resolve();
    link.queue = link.queue.then(() => this.handle(link, data));
    return link.queue;
  }

  restartSfu() {
    if (!this.sfuOn) return;
    if (this.sfu) { try { this.sfu.pc.close(); } catch { /* closed */ } this.sfu = null; }
    for (const peer of this.peers.values()) { peer.streams.clear(); peer.state = 'connecting'; this.onChange(peer.id); }
    clearTimeout(this.sfuRetry);
    this.sfuRetry = setTimeout(() => this.openSfu(), 1500);
  }

  /** The tracks this side sends (null for none). */
  setTrack(slot, track) {
    const old = this.tracks[slot];
    if (old === track) return;
    this.tracks[slot] = track;
    const stream = this.streamOf(slot);
    if (old) stream.removeTrack(old);
    if (track) stream.addTrack(track);
    for (const link of this.links()) this.syncSender(link, slot);
  }

  streamOf(slot) { return slot.startsWith('screen') ? this.screen : slot === 'phone' ? this.phone : this.camera; }

  syncSender(peer, slot) {
    const track = this.tracks[slot];
    const sender = peer.senders[slot];
    const stream = this.streamOf(slot);
    try {
      // (Another camera may have another size: its layers are set anew.)
      if (sender && track) sender.replaceTrack(track).then(() => this.limit(peer, slot), () => {});
      else if (sender && !track) {
        // The camera's senders stay (a null track, no renegotiation); a share's and the callers' go.
        if (slot.startsWith('screen') || slot === 'phone') { peer.pc.removeTrack(sender); delete peer.senders[slot]; } else sender.replaceTrack(null).catch(() => {});
      } else if (!sender && track) {
        // To the router, a line of its own that only sends: addTrack would take over a line the
        // router opened to bring someone else's stream.
        // The camera goes in layers when the server takes them.
        const sendEncodings = this.layers && slot === 'video' ? { sendEncodings: cameraLayers(this.cameraHeight(), this.maxBitrate(slot)) } : {};
        peer.senders[slot] = peer.id === 0 ? peer.pc.addTransceiver(track, { direction: 'sendonly', streams: [stream], ...sendEncodings }).sender : peer.pc.addTrack(track, stream);
        this.limit(peer, slot);
      }
    } catch { /* the connection is closing */ }
  }

  cameraHeight() {
    const s = this.tracks.video?.getSettings?.() ?? {};
    return Math.min(s.width ?? 0, s.height ?? 0);
  }

  maxBitrate(slot) {
    const share = this.sfuOn ? 1 : Math.max(1, this.peers.size);
    return slot === 'screenVideo' ? SCREEN_BITRATE : Math.max(150_000, Math.round((BITRATES[this.quality] ?? BITRATES.normal) / Math.sqrt(share)));
  }

  limit(peer, slot) {
    const sender = peer.senders[slot];
    if (slot === 'audio' && sender?.track) {
      const p = sender.getParameters();
      if (!p.encodings?.length) return;
      if (this.sound.music) p.encodings[0].maxBitrate = this.musicRate(); else if (p.encodings[0].maxBitrate) delete p.encodings[0].maxBitrate; else return;
      sender.setParameters(p).catch(() => {});
      return;
    }
    if (!sender?.track || sender.track.kind !== 'video') return;
    const params = sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    if (params.encodings.length > 1) {
      for (const layer of cameraLayers(this.cameraHeight(), this.maxBitrate(slot))) Object.assign(params.encodings.find((e) => e.rid === layer.rid) ?? {}, layer);
    } else params.encodings[0].maxBitrate = this.maxBitrate(slot);
    sender.setParameters(params).catch(() => {});
  }

  musicRate() { return this.sound.stereo ? MUSIC_BITRATE.stereo : MUSIC_BITRATE.mono; }

  /** Speech or music, one channel or both: every connection agrees on it anew. */
  setSound({ music = false, stereo = false }) {
    const next = { music: Boolean(music), stereo: Boolean(music && stereo) };
    if (next.music === this.sound.music && next.stereo === this.sound.stereo) return;
    this.sound = next;
    for (const link of this.links()) { this.limit(link, 'audio'); this.offer(link); }
  }

  /** The other side's description as this side sends by it: in stereo for music and a shared sound. */
  theirs(description) {
    const stereo = this.sound.stereo || Boolean(this.tracks.screenAudio);
    return { type: description.type, sdp: sent(description.sdp, { stereo, bitrate: this.sound.music ? this.musicRate() : stereo ? MUSIC_BITRATE.stereo : 0 }) };
  }

  /** This side's description, made and set: it says that both channels can be played here. */
  async describe(pc) {
    const answer = pc.signalingState === 'have-remote-offer';
    try {
      const own = answer ? await pc.createAnswer() : await pc.createOffer();
      await pc.setLocalDescription({ type: own.type, sdp: heard(own.sdp) });
    } catch (error) {
      // Closed, or the other side's offer came in between (it is answered; ours follows).
      if (!answer && pc.signalingState !== 'stable') throw error;
      if (answer && pc.signalingState !== 'have-remote-offer') throw error;
      await pc.setLocalDescription();
    }
  }

  setQuality(quality) {
    this.quality = quality;
    for (const link of this.links()) { this.limit(link, 'video'); this.limit(link, 'screenVideo'); }
  }

  /** A connection to `id` (made when someone is known; both sides make theirs). */
  ensure(id) {
    if (this.peers.has(id) || id === this.myId) return this.peers.get(id);
    if (this.sfuOn) {
      // Through the router: an entry for the person's streams, no connection of its own.
      const peer = { id, pc: null, senders: {}, streams: new Map(), state: this.sfu?.state ?? 'new' };
      this.peers.set(id, peer);
      return peer;
    }
    const peer = this.makeLink(id, this.myId > id);
    this.peers.set(id, peer);
    // When nothing is sent yet, ask to receive anyway, so a listener still hears and sees the others.
    const any = Object.values(this.tracks).some(Boolean);
    for (const slot of ['audio', 'video', 'screenVideo', 'screenAudio', 'phone']) if (this.tracks[slot]) this.syncSender(peer, slot);
    // A webinar's attendee is not known to the panelists: it asks first whichever side it is.
    if (!any && (!peer.polite || this.receiveOnly)) { peer.pc.addTransceiver('audio', { direction: 'recvonly' }); peer.pc.addTransceiver('video', { direction: 'recvonly' }); }
    for (const p of this.peers.values()) { this.limit(p, 'video'); }
    return peer;
  }

  /** A connection: to a person (id), or to the router (id 0). */
  makeLink(id, polite) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: 'max-bundle', ...(this.certificate ? { certificates: [this.certificate] } : {}) });
    const peer = { id, pc, polite, makingOffer: false, ignoreOffer: false, senders: {}, streams: new Map(), state: 'new', pending: [], queue: Promise.resolve(), dc: null };
    const router = id === 0;
    if (this.dataChannel && !router) {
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
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.signalOut(peer, { candidate }); };
    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      // From the router: the stream belongs to whoever sent it.
      const owner = router ? this.owners.get(stream.id) : id;
      const holder = router ? (owner ? this.ensure(owner) : null) : peer;
      if (!holder) return;
      const who = holder.id;
      holder.streams.set(stream.id, stream);
      stream.onremovetrack = () => { if (!stream.getTracks().length) holder.streams.delete(stream.id); this.onChange(who); };
      event.track.onunmute = () => this.onChange(who);
      event.track.onmute = () => this.onChange(who);
      event.track.onended = () => this.onChange(who);
      this.onChange(who);
    };
    pc.onconnectionstatechange = () => {
      peer.state = pc.connectionState;
      if (router) {
        for (const p of this.peers.values()) { p.state = pc.connectionState; this.onChange(p.id); }
        if (pc.connectionState === 'failed' && this.sfu === peer) this.restartSfu();
        return;
      }
      if (pc.connectionState === 'failed') pc.restartIce?.();
      this.onChange(id);
    };
    return peer;
  }

  signalOut(peer, data) {
    if (peer.id === 0) this.sendSfu?.(data);
    else this.send(peer.id, data);
  }

  /** An offer from this side (a track came or went, or a lost negotiation is made good). */
  async offer(peer) {
    const { pc } = peer;
    // Something is being agreed on already: the browser asks again when it is done.
    if (pc.signalingState !== 'stable' || peer.makingOffer) { peer.offerAgain = true; return; }
    try {
      peer.makingOffer = true;
      peer.offerAgain = false;
      await this.describe(pc);
      this.signalOut(peer, { description: pc.localDescription });
      if (peer.id !== 0) this.awaitAnswer(peer);
    } catch { peer.offerAgain = true; /* a newer negotiation goes first */ } finally {
      peer.makingOffer = false;
    }
  }

  /** An offer that gets no answer is sent again (every 3 s, five times). It is lost when it comes
   *  while the other side still goes through the router (the two sides leave it one after the
   *  other); the side that does not give way would otherwise wait for that answer for ever and
   *  ignore the other side's offer. */
  awaitAnswer(peer, tries = 0) {
    clearTimeout(peer.resend);
    peer.resend = setTimeout(() => {
      const { pc } = peer;
      if (this.peers.get(peer.id) !== peer || pc.signalingState !== 'have-local-offer' || peer.makingOffer || tries >= 5) return;
      this.signalOut(peer, { description: pc.localDescription });
      this.awaitAnswer(peer, tries + 1);
    }, 3000);
  }

  /** A signal from another person. One at a time per connection: the negotiation's checks
   *  (making an offer? stable?) must see the state the previous message left. */
  signal(from, data) {
    if (this.sfuOn) return Promise.resolve();
    const peer = this.ensure(from);
    if (!peer) return Promise.resolve();
    peer.queue = peer.queue.then(() => this.handle(peer, data));
    return peer.queue;
  }

  async handle(peer, data) {
    const { pc } = peer;
    if (pc.signalingState === 'closed') return;
    try {
      if (data?.description) {
        const description = data.description;
        const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(this.theirs(description));
        for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (description.type === 'offer') {
          await this.describe(pc);
          this.signalOut(peer, { description: pc.localDescription });
        }
        if (peer.offerAgain && pc.signalingState === 'stable') this.offer(peer);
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
    clearTimeout(peer.resend);
    try { peer.pc?.close(); } catch { /* closed */ }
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
    this.closeLinks();
    this.sfuOn = false;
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
      const links = this.sfuOn ? (this.sfu ? [[0, this.sfu]] : []) : [...this.peers];
      for (const [id, peer] of links) {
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
        if (id === 0) {
          // The router's link carries everyone: each person shows its numbers.
          for (const pid of this.peers.keys()) { const x = { ...s, id: pid, via: 'sfu' }; this.stats.set(pid, x); all.push(x); }
          continue;
        }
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

/** The ICE servers: the meeting server's own STUN and TURN (same port) and those its admin added. */
export function iceServersOf(welcome, hostName, port = 47800) {
  const list = [];
  if (welcome?.stun !== false && hostName) {
    const h = hostName.includes(':') && !hostName.startsWith('[') ? `[${hostName}]` : hostName;
    list.push({ urls: `stun:${h}:${port}` });
  }
  // The server's own relay, for networks where two windows cannot reach each other: over UDP, and over
  // TCP where UDP is closed. The server gives a user name and password for this connection.
  if (welcome?.turn?.username && hostName) {
    const h = hostName.includes(':') && !hostName.startsWith('[') ? `[${hostName}]` : hostName;
    list.push({ urls: [`turn:${h}:${port}?transport=udp`, `turn:${h}:${port}?transport=tcp`], username: welcome.turn.username, credential: welcome.turn.credential });
  }
  for (const s of welcome?.ice ?? []) {
    if (typeof s === 'string') list.push({ urls: s });
    else if (s?.urls) list.push(s);
  }
  return list;
}
