// A meeting's picture and sound in this window (watch.rs): shown only while someone pressed
// "Show the picture" on that meeting. The window is a connection of the server's media router that
// only receives; the signals go through the admin calls. The element is kept while the page is
// drawn again (mount puts it back), so the picture does not start over.
import { icon } from './icons.js';

const h = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class RoomWatch {
  /** call(command, args): the admin calls; t: the words; onEnd(reason): the look ended by itself. */
  constructor({ call, t, onEnd }) {
    Object.assign(this, { call, t, onEnd });
    this.code = '';
    this.id = 0;
    this.pc = null;
    this.muted = false;
    this.el = document.createElement('div');
    this.el.className = 'room-screen';
    this.el.addEventListener('click', (event) => {
      if (event.target.closest('[data-room-sound]')) this.setMuted(!this.muted);
      if (event.target.closest('[data-room-full]')) { if (document.fullscreenElement) document.exitFullscreen(); else this.el.requestFullscreen?.().catch(() => {}); }
    });
  }

  async start(code) {
    await this.stop();
    this.code = code;
    const turn = this.turn = Symbol(code);
    this.streams = new Map(); // stream id → MediaStream
    this.owners = new Map(); // stream id → person
    this.people = [];
    this.peopleSeen = '';
    this.viewSent = '';
    this.el.innerHTML = `<div class="room-tiles"></div><div class="room-wait">${icon('timer')}<span>${h(this.t('watch.connecting'))}</span></div>
      <div class="room-bar"><button type="button" class="icon-button" data-room-sound></button><button type="button" class="icon-button" data-room-full title="${h(this.t('watch.full'))}" aria-label="${h(this.t('watch.full'))}">${icon('fullscreen')}</button></div>`;
    this.setMuted(this.muted);
    try {
      const { id } = await this.call('watchStart', { code });
      if (this.turn !== turn) { this.call('watchStop', { id }).catch(() => {}); return; }
      this.id = id;
    } catch (error) {
      if (this.turn === turn) this.reset();
      throw error;
    }
    this.connect();
    this.ask(turn);
  }

  async stop() {
    const id = this.id;
    this.reset();
    if (id) await this.call('watchStop', { id }).catch(() => {});
  }

  reset() {
    this.turn = null;
    this.code = '';
    this.id = 0;
    this.pc?.close();
    this.pc = null;
    for (const v of this.el.querySelectorAll('video')) v.srcObject = null;
    this.el.innerHTML = '';
    this.el.remove();
  }

  /** Puts the picture into the page just drawn. */
  mount(place) {
    if (!place) return;
    place.replaceWith(this.el);
    for (const v of this.el.querySelectorAll('video')) if (v.paused) v.play().catch(() => {});
  }

  setMuted(on) {
    this.muted = on;
    for (const v of this.el.querySelectorAll('video')) v.muted = on;
    const b = this.el.querySelector('[data-room-sound]');
    if (!b) return;
    const label = h(this.t(on ? 'watch.soundOn' : 'watch.soundOff'));
    b.innerHTML = icon(on ? 'speakerOff' : 'speaker');
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  signal(data) { if (this.id) this.call('watchSignal', { id: this.id, data }).catch(() => {}); }

  connect() {
    this.pc?.close();
    this.streams.clear();
    const pc = this.pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
    this.queue = Promise.resolve();
    this.early = [];
    pc.onicecandidate = ({ candidate }) => { if (candidate && this.pc === pc) this.signal({ candidate }); };
    pc.ontrack = ({ streams, track }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      this.streams.set(stream.id, stream);
      stream.onremovetrack = () => { if (!stream.getTracks().length) this.streams.delete(stream.id); if (this.pc === pc) this.draw(); };
      this.draw();
    };
    // A lost connection is made again; the server keeps the look while this window asks.
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && this.pc === pc) this.connect(); };
    // The offer needs a line; the router offers everyone's streams after it.
    pc.addTransceiver('audio', { direction: 'recvonly' });
    this.queue = this.queue.then(async () => { await pc.setLocalDescription(); if (this.pc === pc) this.signal({ description: pc.localDescription }); }).catch(() => {});
  }

  async handle(pc, data) {
    if (this.pc !== pc) return;
    if (data?.closed) { this.connect(); return; }
    if (data?.description) {
      await pc.setRemoteDescription(data.description);
      for (const c of this.early.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (data.description.type === 'offer') { await pc.setLocalDescription(); this.signal({ description: pc.localDescription }); }
    } else if (data?.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate); else this.early.push(data.candidate);
    }
  }

  /** What the router sent since the last time, and who is there. */
  async ask(turn) {
    let quiet = 0;
    while (this.turn === turn) {
      try {
        const r = await this.call('watchPoll', { id: this.id });
        if (this.turn !== turn) return;
        for (const m of r.messages) {
          for (const [stream, id] of Object.entries(m.owners ?? {})) this.owners.set(stream, Number(id));
          this.queue = this.queue.then(() => this.handle(this.pc, m.data)).catch(() => {});
        }
        quiet = r.messages.length ? 0 : quiet + 1;
        const people = JSON.stringify(r.people);
        if (people !== this.peopleSeen) { this.peopleSeen = people; this.people = r.people; this.draw(); }
        this.tellSizes();
      } catch (error) {
        if (this.turn !== turn) return;
        this.reset();
        this.onEnd?.(String(error?.message ?? error));
        return;
      }
      // Quick while the connection is being made, then once a second.
      await new Promise((r) => setTimeout(r, quiet < 20 ? 150 : 1000));
    }
  }

  /** One tile a person (picture and voice), and one for a shared screen. Tiles are kept, not made again. */
  draw() {
    const box = this.el.querySelector('.room-tiles');
    if (!box) return;
    const want = [];
    for (const p of this.people) {
      const mine = [...this.streams.values()].filter((s) => this.owners.get(s.id) === p.id);
      const share = p.screen ? mine.find((s) => s.id === p.share) : null;
      const face = mine.find((s) => s.id === p.camera) ?? mine.find((s) => s !== share && s.id !== p.share);
      if (share) want.push({ key: `${p.id}:screen`, p, stream: share, picture: true, screen: true });
      want.push({ key: `${p.id}:face`, p, stream: face ?? null, picture: Boolean(p.video && face?.getVideoTracks().length) });
    }
    for (const tile of [...box.children]) if (!want.some((w) => w.key === tile.dataset.roomTile)) { tile.querySelector('video').srcObject = null; tile.remove(); }
    for (const w of want) {
      let tile = box.querySelector(`[data-room-tile="${w.key}"]`);
      if (!tile) {
        tile = document.createElement('div');
        tile.className = `room-tile${w.screen ? ' screen' : ''}`;
        tile.dataset.roomTile = w.key;
        tile.innerHTML = `<video autoplay playsinline></video><span class="room-face">${icon('user')}</span><span class="room-name"></span>`;
        tile.querySelector('video').muted = this.muted;
        if (w.screen) box.prepend(tile); else box.append(tile);
      }
      tile.classList.toggle('no-picture', !w.picture);
      tile.querySelector('.room-name').innerHTML = `${icon(w.screen ? 'screenShare' : w.p.audio ? 'mic' : 'micOff')}<span>${h(w.p.name)}</span>`;
      const v = tile.querySelector('video');
      if (v.srcObject !== w.stream) { v.srcObject = w.stream; if (w.stream) v.play().catch(() => {}); }
    }
    const wait = this.el.querySelector('.room-wait');
    wait.hidden = want.some((w) => w.stream);
    wait.querySelector('span').textContent = this.t(this.people.length ? 'watch.connecting' : 'meeting.nobody');
  }

  /** The router picks each camera's size by how large its tile is. */
  tellSizes() {
    if (this.pc?.connectionState !== 'connected') return;
    const view = {};
    for (const v of this.el.querySelectorAll('video')) if (v.srcObject?.getVideoTracks().length) view[v.srcObject.id] = document.hidden ? 0 : Math.round(v.clientHeight * (globalThis.devicePixelRatio || 1));
    const text = JSON.stringify(view);
    if (text === this.viewSent) return;
    this.viewSent = text;
    this.signal({ view });
  }
}
