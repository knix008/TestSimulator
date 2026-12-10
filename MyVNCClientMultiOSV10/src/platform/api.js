// The one door to the VNC engine, the same calls in both hosts:
//  - desktop app: the Rust engine (core/) through Tauri commands; events "vnc-event", "vnc-prompt",
//    "vnc-incoming", "vnc-open";
//  - browser: the JavaScript engine (web/rfb.js) over WebSocket, to servers that take VNC over
//    WebSocket (a web port, or a WebSocket bridge in front of a VNC port). The address book is kept in
//    localStorage there; listening for servers and this computer's files are desktop-only.
// Events have one shape in both: { session, type, ... } as core/src/session.rs Event serializes them.
import { invoke, listen } from './tauriapi.js';
import { RfbClient } from '../web/rfb.js';

export const isDesktop = () => Boolean(globalThis.__TAURI_INTERNALS__);

export class ApiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const desktopCall = async (command, args = {}) => {
  try {
    return await invoke(command, args);
  } catch (error) {
    throw new ApiError(String(error?.message ?? error));
  }
};

/** Desktop-only extras of the host (window, files, dialogs); null in the browser. */
export async function host(command, args = {}) {
  if (!isDesktop()) return null;
  return desktopCall(command, args);
}

// ───────────────────────── events

const handlers = { event: new Set(), prompt: new Set(), incoming: new Set(), open: new Set() };
const emitLocal = (kind, payload) => { for (const fn of handlers[kind]) fn(payload); };
let wired = false;

function wireDesktop() {
  if (wired || !isDesktop()) return;
  wired = true;
  listen('vnc-event', (e) => emitLocal('event', e.payload)).catch(() => {});
  listen('vnc-prompt', (e) => emitLocal('prompt', e.payload)).catch(() => {});
  listen('vnc-incoming', (e) => emitLocal('incoming', e.payload)).catch(() => {});
  listen('vnc-open', (e) => emitLocal('open', e.payload)).catch(() => {});
}

/** kind: event | prompt | incoming | open. Returns an unsubscribe function. */
export function on(kind, fn) {
  wireDesktop();
  handlers[kind].add(fn);
  return () => handlers[kind].delete(fn);
}

// ───────────────────────── the browser engine

const web = {
  sessions: new Map(),
  next: 0,
  prompts: new Map(),
  nextPrompt: 0,
};

function webAsk(question) {
  return new Promise((resolve) => {
    const id = ++web.nextPrompt;
    web.prompts.set(id, resolve);
    emitLocal('prompt', { ...question, prompt: id });
  });
}

function webUrl(options) {
  if (/^wss?:\/\//i.test(options.host)) return options.host;
  const scheme = globalThis.location?.protocol === 'https:' ? 'wss' : 'ws';
  const h = options.host.includes(':') ? `[${options.host}]` : options.host;
  return `${scheme}://${h}:${options.port}/`;
}

const BOOK_KEY = 'myvncclient.book.v1';
const scramble = (text) => (text ? btoa(unescape(encodeURIComponent([...text].reverse().join('')))) : '');
const unscramble = (text) => { try { return text ? [...decodeURIComponent(escape(atob(text)))].reverse().join('') : ''; } catch { return ''; } };

function webBook() {
  try { return JSON.parse(globalThis.localStorage?.getItem(BOOK_KEY) ?? '[]'); } catch { return []; }
}
function storeBook(list) {
  try { globalThis.localStorage?.setItem(BOOK_KEY, JSON.stringify(list)); } catch { /* private mode */ }
}

export const WEB_CLOSE_CODES = { closed: 'closedByServer', notRfb: 'notVnc', cryptoCheck: 'protocol', tightBad: 'protocol' };

function webConnect({ entry, options, password }) {
  const book = webBook();
  const saved = entry ? book.find((e) => e.id === entry) : null;
  const opts = { ...(options ?? saved?.options ?? {}) };
  if (!options && saved) opts.password = unscramble(saved.password);
  if (password) opts.password = password;
  if (!opts.host?.trim()) throw new ApiError('noAddress');
  const id = ++web.next;
  const canvas = document.createElement('canvas');
  canvas.className = 'remote-canvas';
  const event = (payload) => emitLocal('event', { session: id, ...payload });
  const askPassword = async ({ username }) => {
    if (opts.password && !username && !s.passwordUsed) { s.passwordUsed = true; return opts.password; }
    if (opts.password && username && opts.username && !s.passwordUsed) { s.passwordUsed = true; return { username: opts.username, password: opts.password }; }
    const a = await webAsk({ kind: 'credentials', session: id, needUser: Boolean(username) });
    if (!a) return null;
    return username ? { username: a.username, password: a.password } : a.password;
  };
  const rfb = new RfbClient(webUrl(opts), canvas, {
    password: askPassword,
    shared: opts.shared !== false,
    viewOnly: Boolean(opts.viewOnly),
    quality: opts.quality ?? 8,
    compress: opts.compress ?? 6,
    encrypt: opts.encryption !== 'preferOff' && opts.encryption !== 'server',
    encodings: opts.encodings,
    jpeg: opts.jpeg !== false,
    cursorShape: opts.cursorShape !== false,
  });
  const s = { id, rfb, canvas, opts, entry: entry ?? null, info: null, passwordUsed: false, connectedAt: 0, chatOpen: false };
  web.sessions.set(id, s);
  rfb.addEventListener('status', (e) => {
    const d = e.detail;
    if (d.state === 'connecting') event({ type: 'stage', stage: 'connecting' });
    else if (d.state === 'connected') {
      s.connectedAt = Date.now();
      s.info = {
        host: opts.host, port: opts.port, name: d.name, protocol: '3.8', security: d.security, encrypted: d.encrypted,
        width: d.width, height: d.height, serverFormat: '', format: '32 bpp', files: rfb.files.available, fileChanges: rfb.files.available,
        chat: true, extClipboard: false, qemuKeys: false, extDesktopSize: true, continuous: false, fence: false, screens: [], reverse: false,
        connectedAt: s.connectedAt, viewOnly: Boolean(opts.viewOnly), id,
      };
      event({ type: 'connected', info: s.info });
      if (entry) touchEntry(entry);
    } else if (d.state === 'failed') {
      const code = String(d.reason ?? 'error.closed').replace(/^error\./, '');
      // The web engine's reasons, in the desktop engine's words (the same messages on both).
      const mapped = code === 'network' ? (s.connectedAt ? 'closedByServer' : 'connect') : WEB_CLOSE_CODES[code] ?? code;
      event({ type: 'closed', code: mapped, detail: d.detail || (mapped === code ? '' : code) });
    } else if (d.state === 'disconnected') event({ type: 'closed', code: 'closedByUser', detail: '' });
  });
  rfb.addEventListener('features', (e) => {
    if (!s.info) return;
    s.info.files = e.detail.files || s.info.files;
    s.info.fileChanges = e.detail.changes || s.info.fileChanges;
    s.info.chat = e.detail.chat;
    event({ type: 'connected', info: s.info, again: true });
  });
  rfb.addEventListener('resize', (e) => { if (s.info) { s.info.width = e.detail.width; s.info.height = e.detail.height; } event({ type: 'resize', width: e.detail.width, height: e.detail.height }); });
  rfb.addEventListener('update', () => event({ type: 'update' }));
  rfb.addEventListener('cursor', (e) => event({ type: 'cursor', url: e.detail.url, hotX: e.detail.x ?? 0, hotY: e.detail.y ?? 0 }));
  rfb.addEventListener('bell', () => event({ type: 'bell' }));
  rfb.addEventListener('clipboard', (e) => event({ type: 'clipboard', text: e.detail.text }));
  rfb.addEventListener('chat', (e) => {
    if ('open' in e.detail) event({ type: 'chatState', open: e.detail.open });
    else event({ type: 'chat', text: e.detail.text, incoming: true, at: Date.now() });
  });
  rfb.connect();
  const title = saved?.name ?? (opts.port === 5900 || /^wss?:/i.test(opts.host) ? opts.host : `${opts.host}:${opts.port}`);
  return { id, title, entry: entry ?? null, view: saved?.view ?? null, options: { ...opts, password: '' } };
}

function touchEntry(id) {
  const list = webBook();
  const e = list.find((x) => x.id === id);
  if (!e) return;
  e.lastConnected = Date.now();
  e.connections = (e.connections ?? 0) + 1;
  storeBook(list);
}

const ws = (id) => {
  const s = web.sessions.get(id);
  if (!s) throw new ApiError('noSession');
  return s;
};

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let webTransfer = 0;
const WEB = {
  vnc_connect: webConnect,
  parse_server: () => null,
  vnc_close: ({ id }) => { const s = web.sessions.get(id); if (s) { s.rfb.disconnect(); } },
  vnc_forget: ({ id }) => { web.sessions.delete(id); },
  vnc_frame: () => null,
  vnc_redraw: () => null,
  vnc_key: ({ id, keysym, down }) => ws(id).rfb.key(keysym, down),
  vnc_send_keys: ({ id, keys }) => { const r = ws(id).rfb; for (const k of keys) r.key(k, true); for (const k of [...keys].reverse()) r.key(k, false); },
  vnc_release_keys: () => null,
  vnc_pointer: ({ id, x, y, mask }) => ws(id).rfb.pointer(x, y, mask),
  vnc_wheel: ({ id, x, y, dx, dy }) => {
    const r = ws(id).rfb;
    const base = r.buttons & 7;
    const click = (bit) => { r.pointer(x, y, base | bit); r.pointer(x, y, base); };
    for (let i = 0; i < Math.abs(dy); i += 1) click(dy < 0 ? 8 : 16);
    for (let i = 0; i < Math.abs(dx); i += 1) click(dx < 0 ? 32 : 64);
  },
  vnc_clipboard: ({ id, text }) => ws(id).rfb.clipboard(text),
  vnc_chat: ({ id, text }) => { const s = ws(id); if (!s.chatOpen) { s.rfb.chatControl(0xffffffff); s.chatOpen = true; } s.rfb.chat(text); },
  vnc_chat_close: ({ id }) => { const s = ws(id); s.rfb.chatControl(0xfffffffe); s.chatOpen = false; },
  vnc_set_options: ({ id, options }) => {
    const s = ws(id);
    s.rfb.viewOnly = Boolean(options.viewOnly);
    s.rfb.encodingNames = options.encodings;
    s.rfb.jpeg = options.jpeg !== false;
    s.rfb.cursorShape = options.cursorShape !== false;
    s.rfb.setQuality(options.quality ?? 8, options.compress ?? 6);
    s.opts = { ...s.opts, ...options, password: s.opts.password };
    if (s.info) s.info.viewOnly = Boolean(options.viewOnly);
  },
  vnc_refresh: ({ id }) => ws(id).rfb.requestUpdate(false),
  vnc_resize: ({ id, width, height }) => { ws(id).rfb.setDesktopSize(width, height); return true; },
  vnc_info: ({ id }) => {
    const s = ws(id);
    const st = s.rfb.stats;
    // Updates a second, from the count now and at the last question (the panel asks every second).
    const now = performance.now();
    const last = s.fpsAt ?? { t: now, n: st.updates };
    const fps = now - last.t > 200 ? ((st.updates - last.n) * 1000) / (now - last.t) : s.fps ?? 0;
    if (now - last.t > 200) { s.fpsAt = { t: now, n: st.updates }; s.fps = fps; } else s.fpsAt ??= last;
    return { ...(s.info ?? {}), stats: { updates: st.updates, rects: st.rects, bytesIn: st.bytes, bytesOut: st.bytesOut ?? 0, fps: Math.round(fps * 10) / 10, encoding: st.encoding ?? '', counts: {} } };
  },
  vnc_cursor: () => null,
  vnc_screenshot: ({ id, name }) => new Promise((resolve) => ws(id).canvas.toBlob((blob) => { if (blob) download(`${name}.png`, blob); resolve(blob ? `${name}.png` : null); }, 'image/png')),
  answer_prompt: ({ prompt, answer }) => { const r = web.prompts.get(prompt); web.prompts.delete(prompt); r?.(answer); },
  clipboard_get: async () => { try { return await navigator.clipboard.readText(); } catch { return null; } },
  clipboard_set: async ({ text }) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } },
  files_list: async ({ id, path }) => ws(id).rfb.listFiles(path || '/'),
  files_action: async ({ id, action, path, to }) => {
    const r = ws(id).rfb;
    if (action === 'mkdir') return r.makeFolder(path);
    if (action === 'delete') return r.removeFile(path);
    if (action === 'rename') return r.renameFile(path, to);
    throw new ApiError('badAction');
  },
  files_download: async ({ id, remote, name, size }) => {
    const transfer = ++webTransfer;
    const event = (extra) => emitLocal('event', { session: id, type: 'transfer', id: transfer, name, upload: false, done: 0, total: size, finished: false, error: '', ...extra });
    event({});
    ws(id).rfb.download(remote, (done) => event({ done })).then((bytes) => {
      download(name, new Blob([bytes]));
      event({ done: bytes.length, total: bytes.length, finished: true });
    }).catch((e) => event({ finished: true, error: String(e?.message ?? e).replace(/^error\./, '') }));
    return transfer;
  },
  files_upload: async ({ id, remote, files }) => {
    const ids = [];
    for (const file of files ?? []) {
      const transfer = ++webTransfer;
      ids.push(transfer);
      const event = (extra) => emitLocal('event', { session: id, type: 'transfer', id: transfer, name: file.name, upload: true, done: 0, total: file.size, finished: false, error: '', ...extra });
      event({});
      const bytes = new Uint8Array(await file.arrayBuffer());
      const path = `${remote.replace(/\/+$/, '')}/${file.name}`;
      await ws(id).rfb.upload(path, bytes, (done) => event({ done })).then(() => event({ done: bytes.length, finished: true })).catch((e) => event({ finished: true, error: String(e?.message ?? e).replace(/^error\./, '') }));
    }
    return ids;
  },
  files_cancel: ({ id }) => ws(id).rfb.cancelDownload(),
  local_list: () => { throw new ApiError('desktopOnly'); },
  book_list: () => webBook().map((e) => ({ ...e, password: '', hasPassword: Boolean(e.password) })),
  book_save: ({ entry, password }) => {
    const list = webBook();
    const now = Date.now();
    const id = entry.id || `e${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const old = list.find((e) => e.id === id);
    const next = { created: now, lastConnected: 0, connections: 0, thumbnail: '', ...old, ...entry, id, options: { ...entry.options, password: '' }, password: password == null ? old?.password ?? '' : scramble(password) };
    storeBook([...list.filter((e) => e.id !== id), next]);
    return { id };
  },
  book_remove: ({ id }) => storeBook(webBook().filter((e) => e.id !== id)),
  book_set_thumbnail: ({ id, jpeg }) => { const list = webBook(); const e = list.find((x) => x.id === id); if (e) { e.thumbnail = jpeg; storeBook(list); } },
  known_list: () => [],
  known_forget: () => null,
  listen_start: () => { throw new ApiError('desktopOnly'); },
  listen_stop: () => ({ listening: false }),
  listen_status: () => ({ listening: false }),
};

/** Calls the engine: a Tauri command on the desktop, the browser engine otherwise. */
export async function call(command, args = {}) {
  if (isDesktop()) return desktopCall(command, args);
  const fn = WEB[command];
  if (!fn) throw new ApiError('desktopOnly');
  try {
    return await fn(args);
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError(String(error?.message ?? error).replace(/^error\./, ''));
  }
}

/** The browser engine draws into its own canvas; the desktop viewer draws the frames it fetches. */
export const webCanvas = (id) => web.sessions.get(id)?.canvas ?? null;

/** The screen's changed parts (desktop): an ArrayBuffer as vnc_frame returns it. */
export async function frame(id) {
  if (!isDesktop()) return null;
  return invoke('vnc_frame', { id });
}
