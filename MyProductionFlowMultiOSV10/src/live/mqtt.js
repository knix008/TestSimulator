// A small MQTT 3.1.1 client: connect, subscribe, receive. It works over any byte pipe
// { send(bytes), close(), onData, onClose } — a WebSocket or the desktop app's TCP pipe.
const utf8 = new TextEncoder(); const text = new TextDecoder();

const field = (value) => { const b = typeof value === 'string' ? utf8.encode(value) : value; return [b.length >> 8, b.length & 255, ...b]; };
function packet(type, body) {
  const head = [type]; let n = body.length;
  do { head.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7; } while (n > 0);
  return new Uint8Array([...head, ...body]);
}
export const connectPacket = ({ clientId, user = '', password = '', keepAlive = 30 }) => packet(0x10, [...field('MQTT'), 4, 2 | (user ? 128 : 0) | (user && password ? 64 : 0), keepAlive >> 8, keepAlive & 255, ...field(clientId), ...(user ? field(user) : []), ...(user && password ? field(password) : [])]);
export const subscribePacket = (id, topics) => packet(0x82, [id >> 8, id & 255, ...topics.flatMap((name) => [...field(name), 0])]);
export const unsubscribePacket = (id, topics) => packet(0xa2, [id >> 8, id & 255, ...topics.flatMap((name) => field(name))]);

/** Cuts a byte stream into packets; keeps what is not complete yet. */
export class PacketReader {
  constructor() { this.rest = new Uint8Array(0); }
  push(bytes) {
    const all = new Uint8Array(this.rest.length + bytes.length); all.set(this.rest); all.set(bytes, this.rest.length);
    const out = []; let at = 0;
    for (;;) {
      let size = 0; let shift = 0; let i = at + 1; let done = false;
      for (; i < all.length && shift < 28; i++) { size |= (all[i] & 127) << shift; shift += 7; if (!(all[i] & 128)) { done = true; i += 1; break; } }
      if (!done && shift >= 28) throw new Error('not an MQTT stream');
      if (!done || i + size > all.length) break;
      out.push({ type: all[at] >> 4, flags: all[at] & 15, body: all.subarray(i, i + size) });
      at = i + size;
    }
    this.rest = all.slice(at);
    return out;
  }
}

/** Does a topic belong to a subscription with + and #? */
export function topicMatches(filter, topic) {
  const f = filter.split('/'); const t = topic.split('/');
  if (topic.startsWith('$') && (f[0] === '#' || f[0] === '+')) return false;
  for (let i = 0; i < f.length; i++) { if (f[i] === '#') return true; if (i >= t.length || (f[i] !== '+' && f[i] !== t[i])) return false; }
  return f.length === t.length;
}

const REFUSED = { 1: 'the broker does not speak MQTT 3.1.1', 2: 'client name refused', 3: 'the broker is not available', 4: 'wrong user name or password', 5: 'not authorized' };

export class MqttClient {
  /** `onMessage(topic, text)`; `onClose(error)` once when the connection ends. */
  constructor({ user, password, onMessage, onClose, keepAlive = 30 }) { Object.assign(this, { user, password, onMessage, onClose, keepAlive }); this.nextId = 1; }
  connect(pipe) {
    this.pipe = pipe; const reader = new PacketReader();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error('no answer from the broker')), 8000);
      const fail = (error) => { clearTimeout(timer); this.end(error); reject(error ?? new Error('closed')); };
      pipe.onClose = (error) => fail(error ?? new Error('the broker closed the connection'));
      pipe.onData = (bytes) => {
        this.heard = Date.now();
        try {
          for (const p of reader.push(bytes)) {
            if (p.type === 2) {
              if (p.body[1]) { fail(new Error(REFUSED[p.body[1]] ?? `refused (${p.body[1]})`)); return; }
              clearTimeout(timer); this.pinger = setInterval(() => this.ping(), this.keepAlive * 500); resolve(this);
            } else if (p.type === 3) {
              const n = (p.body[0] << 8) | p.body[1]; const qos = (p.flags >> 1) & 3; let at = 2 + n;
              if (qos) { const id = [p.body[at], p.body[at + 1]]; at += 2; this.send(new Uint8Array([qos === 1 ? 0x40 : 0x50, 2, ...id])); }
              this.onMessage?.(text.decode(p.body.subarray(2, 2 + n)), text.decode(p.body.subarray(at)));
            } else if (p.type === 6) this.send(new Uint8Array([0x70, 2, p.body[0], p.body[1]]));
          }
        } catch (error) { fail(error); }
      };
      this.send(connectPacket({ clientId: `flow-${Math.random().toString(36).slice(2, 12)}`, user: this.user, password: this.password, keepAlive: this.keepAlive }));
    });
  }
  send(bytes) { this.pipe?.send(bytes); }
  id() { this.nextId = (this.nextId % 65535) + 1; return this.nextId; }
  subscribe(topics) { if (topics.length) this.send(subscribePacket(this.id(), topics)); }
  unsubscribe(topics) { if (topics.length) this.send(unsubscribePacket(this.id(), topics)); }
  ping() { if (Date.now() - this.heard > this.keepAlive * 2000) { this.end(new Error('the broker does not answer')); return; } this.send(new Uint8Array([0xc0, 0])); }
  end(error = null) {
    if (this.ended) return;
    this.ended = true; clearInterval(this.pinger);
    if (!error) { try { this.send(new Uint8Array([0xe0, 0])); } catch { /* already closed */ } }
    const pipe = this.pipe; if (pipe) { pipe.onData = null; pipe.onClose = null; pipe.close(); }
    this.onClose?.(error);
  }
}
