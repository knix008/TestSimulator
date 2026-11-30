// Incremental text/event-stream parser (WHATWG HTML "server-sent events" §9.2.6).
// Handles a leading BOM, CRLF / CR / LF line ends (also a CR at the end of one chunk and LF at the start of the
// next), multi-line data, id (ignored when it contains NUL), retry (digits only), comments and UTF-8 split across chunks.

/**
 * @typedef {{ type: string, data: string, id: string, retry?: number, origin?: string }} SseEvent
 *   type = the `event:` field or 'message'; id = the last event id at dispatch time
 */

export class SseParser {
  /**
   * @param {{ onEvent?: (e: SseEvent) => void, onComment?: (text: string) => void, onRetry?: (ms: number) => void }} [handlers]
   */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.decoder = new TextDecoder('utf-8');
    this.buffer = '';
    this.started = false;
    this.pendingCR = false;
    this.lastEventId = '';
    this.retry = undefined;
    this._reset();
  }
  _reset() { this.data = ''; this.hasData = false; this.eventType = ''; this.retryInEvent = undefined; }

  /** @param {string|Uint8Array} chunk  @returns {SseEvent[]} the events completed by this chunk */
  push(chunk) {
    let text = typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    if (!this.started && text.length) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    if (this.pendingCR && text.startsWith('\n')) text = text.slice(1);
    this.pendingCR = false;
    this.buffer += text;
    const out = [];
    let start = 0;
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer.charCodeAt(i);
      if (ch !== 10 && ch !== 13) continue;
      const line = this.buffer.slice(start, i);
      if (ch === 13) {
        if (i + 1 < this.buffer.length) { if (this.buffer.charCodeAt(i + 1) === 10) i++; }
        else this.pendingCR = true;
      }
      start = i + 1;
      const ev = this._line(line);
      if (ev) out.push(ev);
    }
    this.buffer = this.buffer.slice(start);
    return out;
  }

  /** End of stream: an unterminated last event is discarded (as browsers do). @returns {SseEvent[]} */
  end() {
    const tail = this.decoder.decode();
    const out = tail ? this.push(tail) : [];
    this.buffer = '';
    this._reset();
    return out;
  }

  _line(line) {
    if (line === '') return this._dispatch();
    if (line.startsWith(':')) { this.handlers.onComment?.(line.slice(1).replace(/^ /, '')); return null; }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event': this.eventType = value; break;
      case 'data': this.data += `${value}\n`; this.hasData = true; break;
      case 'id': if (!value.includes('\0')) this.lastEventId = value; break;
      case 'retry': if (/^\d+$/.test(value)) { this.retry = Number(value); this.retryInEvent = this.retry; this.handlers.onRetry?.(this.retry); } break;
      default: break;
    }
    return null;
  }

  _dispatch() {
    if (!this.hasData) { this._reset(); return null; }
    const ev = { type: this.eventType || 'message', data: this.data.endsWith('\n') ? this.data.slice(0, -1) : this.data, id: this.lastEventId };
    if (this.retryInEvent !== undefined) ev.retry = this.retryInEvent;
    this._reset();
    this.handlers.onEvent?.(ev);
    return ev;
  }
}

/** Parse a whole text/event-stream body. @returns {SseEvent[]} */
export function parseSse(text) {
  const p = new SseParser();
  return [...p.push(text), ...p.end()];
}

/** Serialize an event (for mock servers / tests). */
export function formatSse({ type, data = '', id, retry, comment } = {}) {
  let out = '';
  if (comment != null) out += String(comment).split(/\r\n|\r|\n/).map((l) => `: ${l}\n`).join('');
  if (type && type !== 'message') out += `event: ${type}\n`;
  if (id != null) out += `id: ${id}\n`;
  if (retry != null) out += `retry: ${retry}\n`;
  out += String(data).split(/\r\n|\r|\n/).map((l) => `data: ${l}\n`).join('');
  return `${out}\n`;
}
