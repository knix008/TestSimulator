// The page's line to the core: one WebSocket, requests `{rq, op, ...}` → `{re, ok, data|error}`,
// plus `{ev, ...}` events. Reconnects by itself; `status` listeners hear "open" / "closed".

export class CoreClient {
  constructor(resolveUrl) {
    this.resolveUrl = resolveUrl;
    this.ws = null;
    this.next = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.open = false;
    this.retry = 300;
    this.queue = [];
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  fire(event, value) {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        fn(value);
      } catch (error) {
        console.error(error);
      }
    }
  }

  async connect() {
    let url;
    try {
      url = await this.resolveUrl();
    } catch (error) {
      console.error(error);
      return this.reconnectLater();
    }
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.url = url;
    this.ws = ws;
    ws.onopen = () => {
      this.open = true;
      this.retry = 300;
      for (const text of this.queue.splice(0)) ws.send(text);
      this.fire("status", "open");
    };
    ws.onmessage = (message) => {
      let data;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      if (data.re !== undefined) {
        const waiter = this.pending.get(data.re);
        if (!waiter) return;
        this.pending.delete(data.re);
        if (data.ok) waiter.resolve(data.data);
        else waiter.reject(Object.assign(new Error(data.error || "error"), { code: data.error }));
      } else if (data.ev) {
        this.fire(data.ev, data);
        this.fire("*", data);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasOpen = this.open;
      this.open = false;
      for (const waiter of this.pending.values()) waiter.reject(Object.assign(new Error("closed"), { code: "closed" }));
      this.pending.clear();
      if (wasOpen) this.fire("status", "closed");
      this.reconnectLater();
    };
  }

  reconnectLater() {
    setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, 5000);
  }

  /** Sends binary data (a piece of a call recording). Waits for the connection like requests do. */
  sendBinary(data) {
    if (this.open) this.ws.send(data);
    else this.queue.push(data);
  }

  /** The address of a recorded call on the core's port (for the player). */
  recordingUrl(id) {
    if (!this.url) return "";
    const u = new URL(this.url);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = `/rec/${id}.webm`;
    return u.toString();
  }

  /** Sends one request; resolves with its data or rejects with `error.code`. */
  op(op, args = {}) {
    const rq = ++this.next;
    const text = JSON.stringify({ ...args, rq, op });
    return new Promise((resolve, reject) => {
      this.pending.set(rq, { resolve, reject });
      if (this.open) this.ws.send(text);
      else this.queue.push(text);
    });
  }
}
