// The page's connection to the server (web/src/stage.rs): one WebSocket for the management commands,
// the X windows' pictures and what is typed and clicked.
import { picture } from './pixels.js';

let socket = null;
let next = 1;
const waiting = new Map();
const hearers = new Set();
const held = [];

/** Hears every message: an object with `t`, or { t: 'picture', … }. */
export function hear(f) {
  hearers.add(f);
  return () => hearers.delete(f);
}
const pass = (m) => { for (const f of hearers) f(m); };

export function say(message) {
  const s = JSON.stringify(message);
  if (socket?.readyState === 1) socket.send(s); else if (message.t === 'call') held.push(s);
}

export function call(command, args = {}) {
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    say({ t: 'call', id, command, args });
  });
}

export function open(query = '') {
  if (socket) return;
  const at = new URL(`./ws${query}`, location.href);
  at.protocol = at.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(at);
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => { pass({ t: 'open' }); for (const s of held.splice(0)) socket.send(s); };
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') {
      const p = picture(data);
      pass({ t: 'picture', ...p });
      // Told once it is drawn: the server then sends the next.
      if (p.last) say({ t: 'ok' });
      return;
    }
    const m = JSON.parse(data);
    if (m.t === 'done') {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if ('error' in m) w?.reject(new Error(m.error)); else w?.resolve(m.ok);
      return;
    }
    pass(m);
  };
  socket.onclose = () => {
    socket = null;
    for (const w of waiting.values()) w.reject(new Error('gone'));
    waiting.clear();
    pass({ t: 'lost' });
    setTimeout(async () => {
      // Signed out, or the server was started again: the sign-in page comes back with a reload.
      const ok = await fetch('./buildinfo.js', { method: 'HEAD' }).then((r) => r.status, () => 0);
      if (ok === 401) location.reload(); else open(query);
    }, 1500);
  };
}
