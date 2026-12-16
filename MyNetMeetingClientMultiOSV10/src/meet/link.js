// The connection to a meeting server (PROTOCOL.md). One JSON message per WebSocket text frame.
//  - desktop: the Rust side keeps the connection (src-tauri/src/net.rs: TLS pinned by the server's
//    fingerprint, reconnects by itself); messages come as the `meet-event` event, `_net` tells its state;
//  - browser (the server's --web-root): a WebSocket to the page's own server; it reconnects here.
// After a reconnect the session says hello again and goes back into the meeting it was in.
import { host, isDesktop } from '../platform/api.js';
import { listen } from '../platform/tauriapi.js';

const PING_MS = 15000;

export class Link {
  /** onMessage(msg) for every server message; onState({state, ...}) for open / retry / closed / trust. */
  constructor({ onMessage, onState }) {
    this.onMessage = onMessage;
    this.onState = onState;
    this.ws = null;
    this.address = '';
    this.fingerprint = '';
    this.open = false;
    this.closedByUs = false;
    this.retry = 0;
    this.stopListen = null;
    this.timer = 0;
    this.queue = [];
    this.desktop = isDesktop();
  }

  /** The address as written (host, host:port, https://…); fingerprint: the one trusted before, if any. */
  async connect(address, fingerprint = '') {
    this.close();
    this.closedByUs = false;
    this.address = address;
    this.fingerprint = fingerprint;
    if (this.desktop) {
      if (!this.stopListen) {
        this.stopListen = await listen('meet-event', ({ payload }) => {
          let msg;
          try { msg = JSON.parse(payload); } catch { return; }
          if (msg.t === '_net') this.netState(msg); else this.onMessage(msg);
        });
      }
      await host('meet_connect', { address, fingerprint: fingerprint || null });
      return;
    }
    this.openSocket();
  }

  netState(msg) {
    if (msg.state === 'open') {
      this.open = true;
      this.fingerprint = msg.fingerprint ?? '';
      for (const text of this.queue.splice(0)) host('meet_send', { text }).catch(() => {});
    } else {
      this.open = false;
    }
    const error = String(msg.error ?? '');
    if (error.startsWith('tls.fingerprint:')) {
      this.onState({ state: 'trust', fingerprint: error.slice('tls.fingerprint:'.length), address: this.address });
      return;
    }
    this.onState({ ...msg, error });
  }

  openSocket() {
    const secure = location.protocol === 'https:';
    const url = /^wss?:\/\//.test(this.address) ? this.address : `${secure ? 'wss' : 'ws'}://${this.address || location.host}/ws`;
    let ws;
    try { ws = new WebSocket(url); } catch { this.onState({ state: 'closed', error: 'net.badAddress' }); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.open = true;
      this.retry = 0;
      this.onState({ state: 'open', host: location.hostname, port: Number(location.port) || (secure ? 443 : 80), tls: secure });
      for (const text of this.queue.splice(0)) ws.send(text);
      clearInterval(this.timer);
      this.timer = setInterval(() => this.send({ t: 'ping' }), PING_MS);
    };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      clearInterval(this.timer);
      const was = this.open;
      this.open = false;
      if (this.ws !== ws || this.closedByUs) return;
      this.retry = Math.min(this.retry + 1, 6);
      const seconds = Math.min(30, 2 ** (this.retry - 1));
      this.onState({ state: 'retry', seconds, error: was ? 'net.lost' : 'net.refused' });
      setTimeout(() => { if (!this.closedByUs && this.ws === ws) this.openSocket(); }, seconds * 1000);
    };
  }

  send(msg) {
    const text = JSON.stringify(msg);
    if (this.desktop) {
      if (!this.open) { if (msg.t !== 'ping' && msg.t !== 'signal') this.queue.push(text); return; }
      host('meet_send', { text }).catch(() => { if (msg.t !== 'signal') this.queue.push(text); });
      return;
    }
    if (this.ws?.readyState === 1) this.ws.send(text);
    else if (msg.t !== 'ping' && msg.t !== 'signal') this.queue.push(text);
  }

  close() {
    this.closedByUs = true;
    this.open = false;
    this.queue = [];
    clearInterval(this.timer);
    if (this.desktop) host('meet_close').catch(() => {});
    if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch { /* gone */ } }
  }

  /** The server's address over HTTP for files (browser: the page's own origin). */
  httpBase() {
    return this.desktop ? '' : `${location.protocol}//${location.host}`;
  }
}

/** Whether an address names the server a window is connected to (`conn`): the same one, or another of the
 *  server's own addresses (welcome.addresses) when this computer is the server's or in its network. */
export function isSameServer(target, conn, welcome) {
  const at = /^(?:(https?|wss?):\/\/)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?(?:[/?#].*)?$/i.exec(String(target ?? '').trim());
  if (!at || conn?.state !== 'open' || !welcome) return false;
  const bare = (x) => String(x ?? '').replace(/^\[|\]$/g, '').toLowerCase();
  const loop = (x) => /^(localhost|127\.\d+\.\d+\.\d+|::1)$/.test(x);
  if (/^(http|ws)$/i.test(at[1] ?? '') === Boolean(conn.tls)) return false;
  const [host, here] = [bare(at[2]), bare(conn.host)];
  if (Number(at[3] ?? 47800) !== Number(conn.port)) return false;
  if (host === here || (loop(host) && loop(here))) return true;
  const own = (welcome.addresses ?? []).map(bare);
  return own.includes(host) && (loop(here) || own.includes(here));
}

/** A meeting code from what the user typed or pasted (a link, an invitation, digits with or without dashes). */
export function parseCode(text) {
  const value = String(text ?? '');
  const url = findUrl(value);
  // In a link the code is after # (and before ?pwd=…); otherwise the first ten digits in a row (dashes allowed).
  const part = url ? (url.includes('#') ? url.slice(url.indexOf('#') + 1) : '').replace(/[?&].*$/, '') : value;
  const digits = (/(?<!\d)\d{3}[-\s]?\d{4}[-\s]?\d{3}(?!\d)/.exec(part)?.[0] ?? part).replace(/\D/g, '');
  if (digits.length !== 10) return '';
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

/** The first link in a text (a whole invitation may be pasted). */
function findUrl(text) {
  return /(?:mynetmeeting|mymeet|https?|wss?):\/\/[^\s<>"']+/i.exec(text)?.[0] ?? '';
}

/** The passcode in a link (?pwd=…) or on an invitation's passcode line. */
export function parsePasscode(text) {
  const value = String(text ?? '');
  const pwd = /[?&]pwd=([^&\s#]+)/.exec(findUrl(value));
  if (pwd) { try { return decodeURIComponent(pwd[1]); } catch { return pwd[1]; } }
  return /(?:^|\n)\s*(?:passcode|암호)\s*[:：]\s*(\S+)/i.exec(value)?.[1] ?? '';
}

/** Splits a pasted link or invitation into server address, meeting code and passcode: https://host:port/#code?pwd=…. */
export function parseLink(text) {
  const raw = String(text ?? '').trim();
  const value = findUrl(raw) || raw;
  const code = parseCode(raw);
  const passcode = parsePasscode(raw);
  const url = findUrl(raw);
  const register = /#register\//i.test(url || raw);
  const token = /[?&]tk=([^&\s#]+)/.exec(url || raw)?.[1] ?? '';
  const panelist = /[?&]pk=([0-9a-f]{24})\b/i.exec(url || raw)?.[1] ?? '';
  const m = /^(?:(mynetmeeting|mymeet|https?|wss?):\/\/)?([^/#?\s]+)[^#]*#?(.*)$/i.exec(value);
  const extra = { ...(register ? { register: true } : {}), ...(token ? { token } : {}), ...(panelist ? { panelist } : {}) };
  if (!m || !/[.:a-z]/i.test(m[2]) || /^\d[\d-]*$/.test(m[2])) return { address: '', code, passcode, ...extra };
  const scheme = (m[1] ?? '').toLowerCase();
  // mynetmeeting://join?… has no server in it; mynetmeeting://host:port/#code has.
  if ((scheme === 'mynetmeeting' || scheme === 'mymeet') && /^join$/i.test(m[2])) return { address: '', code, passcode, ...extra };
  const address = scheme === 'http' || scheme === 'ws' ? `http://${m[2]}` : m[2];
  return { address, code, passcode, ...extra };
}
