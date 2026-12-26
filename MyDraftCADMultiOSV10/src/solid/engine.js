// The 3D engine for the page, one for each open model, in a worker of its own:
// await e.ask('state'), await e.bytes('get', { path }), await e.scene().
import { L } from '../i18n.js';

/** Compiled once, then shared by every worker. */
let module = null;
const decoder = new TextDecoder();

export class Engine {
  /** `heard`: { progress(0…1), broken(why) }. */
  constructor(heard = {}) {
    this.heard = heard;
    this.last = 0;
    this.waiting = new Map();
    this.begin();
  }
  begin() {
    const w = this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      if (data.module) { module = data.module; return; }
      if ('got' in data) { this.heard.progress?.(data.got); return; }
      const q = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.broken) { q?.no(new Error(data.broken)); this.stop(data.broken); } else q?.yes(new Uint8Array(data.answer));
    };
    w.onerror = (e) => this.stop(e.message);
    w.postMessage({ module });
  }
  /** After a crash the engine's memory cannot be trusted: a new one takes its place. */
  stop(why) {
    this.worker?.terminate();
    for (const q of this.waiting.values()) q.no(new Error(why || L('3D 엔진이 멈췄습니다.', 'The 3D engine stopped.')));
    this.waiting.clear();
    this.begin();
    this.heard.broken?.(why);
  }
  /** Ends what it is doing, for a feature that takes too long. */
  cancel() { this.stop(L('그만두었습니다.', 'Stopped.')); }
  close() { this.worker?.terminate(); this.worker = null; this.waiting.clear(); }
  get busy() { return this.waiting.size > 0; }

  raw(name, args) {
    return new Promise((yes, no) => {
      if (!this.worker) { no(new Error('closed')); return; }
      const id = ++this.last;
      this.waiting.set(id, { yes, no });
      this.worker.postMessage({ id, question: { do: name, ...args } });
    });
  }
  async bytes(name, args = {}) {
    const b = await this.raw(name, args);
    if (b[0] === 0) return b.subarray(1);
    throw new Error(JSON.parse(decoder.decode(b)).error);
  }
  async ask(name, args = {}) {
    const r = JSON.parse(decoder.decode(await this.raw(name, args)));
    if ('error' in r) throw new Error(r.error);
    return r.ok;
  }
  /** What is to be seen: { bodies, sketches, guides, n } with `[from, count]` places in `n`. */
  async scene(name = 'scene', args = {}) {
    const b = (await this.bytes(name, args)).slice();
    const length = new DataView(b.buffer).getUint32(0, true);
    return { ...JSON.parse(decoder.decode(b.subarray(4, 4 + length))), n: new Float32Array(b.buffer, 4 + length) };
  }
}
