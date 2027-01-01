// The bytes of a big file for the hex editor: pages are read when they are shown, edits go to the
// app process (src-tauri/src/large.rs). It has a length like an array; get(i) is undefined until
// the page has come (onLoad tells when).
export const PAGE = 64 * 1024;
const MAX_PAGES = 128;

export class PagedBytes {
  /** call(command, args) → Promise: large_bytes (ArrayBuffer), large_edit_bytes, large_undo …; encode(bytes) → base64 */
  constructor({ id, status, call, encode, onLoad, onError }) {
    Object.assign(this, { id, status, length: status.size, callApp: call, encode, onLoad, onError });
    this.pages = new Map();
    this.stale = new Set();
    this.asked = new Set();
    this.queue = Promise.resolve();
    this.edits = 0;
  }

  enqueue(job) {
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    return run;
  }

  get dirty() { return Boolean(this.status.dirty); }

  get(at) {
    const n = Math.floor(at / PAGE);
    const page = this.pages.get(n);
    if (!page || this.stale.has(n)) this.load(n);
    return page?.[at - n * PAGE];
  }

  load(n) {
    if (this.asked.has(n) || n * PAGE >= this.length) return;
    this.asked.add(n);
    const edits = this.edits;
    this.enqueue(() => this.callApp('large_bytes', { id: this.id, at: n * PAGE, len: PAGE })).then((data) => {
      this.asked.delete(n);
      // (Edited since it was asked for: what came may be old. The next drawing asks again.)
      if (edits === this.edits) {
        this.pages.delete(n);
        this.pages.set(n, new Uint8Array(data));
        this.stale.delete(n);
        if (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value);
      }
      this.onLoad?.();
    }, (error) => this.onError?.(error)); // (stays asked: no endless retries)
  }

  /** The bytes [from, to), read in blocks. */
  async slice(from, to) {
    const out = new Uint8Array(Math.max(0, Math.min(to, this.length) - from));
    for (let at = 0; at < out.length;) {
      const data = new Uint8Array(await this.enqueue(() => this.callApp('large_bytes', { id: this.id, at: from + at, len: Math.min(4 * 1024 * 1024, out.length - at) })));
      if (!data.length) break;
      out.set(data, at);
      at += data.length;
    }
    return out;
  }

  changed(from) {
    this.edits += 1;
    for (const n of this.pages.keys()) if ((n + 1) * PAGE > from) this.stale.add(n);
  }

  /** Replaces [from, to) with bytes. */
  edit(from, to, insert, group) {
    this.edits += 1;
    if (insert.length === to - from) {
      insert.forEach((value, i) => { const n = Math.floor((from + i) / PAGE); const page = this.pages.get(n); if (page) page[from + i - n * PAGE] = value; });
    } else this.changed(from);
    this.length += insert.length - (to - from);
    this.status = { ...this.status, dirty: true, canUndo: true, canRedo: false };
    this.enqueue(() => this.callApp('large_edit_bytes', { id: this.id, at: from, len: to - from, data: this.encode(insert), group })).then((reply) => { this.status = reply.status; }, (error) => this.onError?.(error));
  }

  /** The place that changed, or null. */
  async undo(redo) {
    const reply = await this.enqueue(() => this.callApp('large_undo', { id: this.id, redo }));
    this.status = reply.status;
    this.length = reply.status.size;
    this.changed(0);
    return reply.place?.from ?? null;
  }

  async find(needle, from) {
    return (await this.enqueue(() => this.callApp('large_find_bytes', { id: this.id, data: this.encode(needle), from })))?.[0] ?? -1;
  }

  async save(path) {
    const stat = await this.enqueue(() => this.callApp('large_save', { id: this.id, path }));
    this.status = (await this.enqueue(() => this.callApp('large_status', { id: this.id }))).status;
    return stat;
  }

  close() { this.callApp('large_close', { id: this.id }).catch(() => {}); }
}
