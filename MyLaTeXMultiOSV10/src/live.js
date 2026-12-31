// The open connection to the server (web): who is in a project, changes of others, and how far work is. It comes
// back by itself when it breaks; what was written meanwhile is sent then.
import { setLive, told } from './platform/backend.js';

export class Live {
  constructor(hooks) { this.hooks = hooks; this.id = 0; this.wait = 500; this.docs = new Map(); this.projects = new Set(); this.connect(); }
  connect() {
    if (this.ended) return;
    const at = new URL('api/live', document.baseURI); at.protocol = at.protocol.replace('http', 'ws');
    const ws = new WebSocket(at); this.ws = ws;
    ws.onmessage = ({ data }) => this.heard(JSON.parse(data));
    ws.onclose = () => { if (this.ws !== ws) return; if (this.id) this.hooks.lost(); this.id = 0; setLive(0); if (!this.ended) { setTimeout(() => this.connect(), this.wait); this.wait = Math.min(15000, this.wait * 1.7); } };
  }
  end() { this.ended = true; this.ws?.close(); }
  get on() { return this.id > 0; }
  say(m) { if (this.ws?.readyState === 1 && this.id) this.ws.send(JSON.stringify(m)); }
  enter(p) { this.projects.add(p); this.say({ t: 'enter', p }); }
  leave(p) { this.projects.delete(p); this.say({ t: 'leave', p }); }
  key(p, path) { return `${p}\n${path}`; }
  /** `doc` hears about one file: { state() → { epoch, version }, heard(message) } */
  open(p, path, doc) { this.docs.set(this.key(p, path), doc); this.say({ t: 'open', p, path, ...doc.state() }); }
  close(p, path) { this.docs.delete(this.key(p, path)); this.say({ t: 'close', p, path }); }
  heard(m) {
    if (m.t === 'hi') {
      const again = this.wait > 500; this.id = m.id; this.wait = 500; setLive(m.id);
      for (const p of this.projects) this.say({ t: 'enter', p });
      for (const [k, d] of this.docs) { const [p, path] = k.split('\n'); this.say({ t: 'open', p, path, ...d.state() }); }
      this.hooks.back(again); return;
    }
    if (m.t === 'tell') { told(m); return; }
    if (m.path && ['doc', 'updates', 'again', 'readonly'].includes(m.t)) { const d = this.docs.get(this.key(m.p, m.path)); if (m.t === 'again') { if (d) this.say({ t: 'open', p: m.p, path: m.path, ...d.state() }); } else d?.heard(m); return; }
    this.hooks.heard(m);
  }
}
