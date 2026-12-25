// What only the desktop program can do: a window without a frame of its own, files with a place,
// asking AI services past the browser's rules. In a browser everything here stays aside.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, say } from './ui.js';

const T = window.__TAURI__;
export const desktop = Boolean(T);
export const invoke = (name, args) => T.core.invoke(name, args);
const own = () => T.window.getCurrentWindow();

/** Minimize, maximize and close, at the right end of the title row. */
export const windowButtons = () => (desktop ? `<span class="window">${button('win-min', 'winmin', L('최소화', 'Minimize'), { text: false, cls: 'bare' })}${button('win-max', 'winmax', L('최대화', 'Maximize'), { text: false, cls: 'bare' })}${button('win-close', 'winclose', L('닫기', 'Close'), { text: false, cls: 'bare' })}</span>` : '');

export async function windowDo(what) {
  if (what === 'min') own().minimize();
  if (what === 'max') own().toggleMaximize();
  if (what === 'close') own().close();
}

/** Writes a file. `path`: one chosen before; else a dialog offers `name`. Answers the path, or null. */
export async function write(name, data, path) {
  const b = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
  return T.core.invoke('save_file', b, { headers: { [path ? 'path' : 'name']: encodeURIComponent(path ?? name) } });
}
export const pick = (folder = null) => invoke('pick_file', { folder, label: L('건물과 도면', 'Buildings and drawings'), kinds: ['mbs', 'ifc', 'dxf', 'json'] });
export const read = async (path) => new TextDecoder().decode(await invoke('read_file', { path }));
export const base = (path) => path.split(/[\\/]/).pop();

/** The width the title needs, whatever the window has. The toolbar fits itself (App.fitBar). */
function needed() {
  const wide = (el) => { const c = el.cloneNode(true); c.removeAttribute('id'); c.style.cssText = 'position:absolute;visibility:hidden;width:max-content;left:0;top:0'; for (const d of c.querySelectorAll('#doc')) d.remove(); el.parentNode.append(c); const w = c.offsetWidth; c.remove(); return w; };
  return Math.max(1010, ...[$('#title')].filter(Boolean).map((e) => { const id = e.id; const w = wide(e); return id === 'title' || id === 'bar' ? w + 24 : w; }));
}
export function fitWindow() {
  if (!desktop) return;
  invoke('set_min_size', { width: Math.min(needed(), screen.availWidth), height: 600 });
}

/** Opens a file whose place is known; it is saved there again. */
export async function openPath(app, path) {
  let text;
  try { text = await read(path); } catch (e) { say(problem(e), true); invoke('remember_file', { path, keep: false }); app.recent?.(); return; }
  if (!(await app.openFile(base(path), text))) return;
  if (/\.(mbs|json)$/i.test(path)) app.path = path;
  if (!/\.dxf$/i.test(path)) invoke('remember_file', { path, keep: true });
  app.arrange();
}

export async function start(app) {
  if (!desktop) return;
  document.documentElement.classList.add('desktop');
  // The browser inside would reload, print or search the page; the program has its own ways.
  addEventListener('keydown', (e) => { const k = e.key.toLowerCase(); if (k === 'f5' || k === 'f3' || ((e.ctrlKey || e.metaKey) && ['r', 'p', 'f', 'j', 'u', 'g', 's', 'o', 'n'].includes(k))) e.preventDefault(); }, true);
  addEventListener('contextmenu', (e) => { if (!/INPUT|TEXTAREA/.test(e.target.tagName)) e.preventDefault(); });
  let asking = false;
  await T.event.listen('close-asked', async () => {
    invoke('close_heard');
    if (asking) return;
    asking = true;
    if (await app.leave()) invoke('close_now');
    asking = false;
  });
  const given = async () => { const [path] = await invoke('startup_files'); if (path) await openPath(app, path); };
  await T.event.listen('files-given', given);
  own().onResized(async () => { const b = $('[data-act=win-max]'); if (b) b.innerHTML = icon((await own().isMaximized()) ? 'winrestore' : 'winmax'); fitWindow(); });
  fitWindow();
  invoke('window_ready');
  await given();
}

/** fetch() for AI services: asked by the program, as many services turn pages away. */
export async function http(url, { method, headers, body, signal } = {}) {
  if (!desktop) return fetch(url, { method, headers, body, signal });
  const stopped = new Promise((_, no) => { const out = () => no(signal.reason ?? new DOMException('stopped', 'AbortError')); if (signal?.aborted) out(); signal?.addEventListener('abort', out, { once: true }); });
  const r = await Promise.race([invoke('ask_service', { url, headers: Object.entries(headers ?? {}), body: body ?? null }), stopped]);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.text };
}
