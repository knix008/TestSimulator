// What only the desktop program can do: a window without a frame of its own, files with a place.
// In a browser everything here stays aside.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, say, base64 } from './ui.js';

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
/** What can be opened. */
export const KINDS = ['mdc', 'dxf', 'dwg', 'jww', 'pic', 'json'];
/** Models of the 3D part (solid/model.js). */
export const SHAPES = ['sc', 'step', 'stp', 'iges', 'igs', 'fcstd', '3dm', '3mf', 'stl', 'obj', 'ply', 'glb', 'gltf'];
export const pick = (folder = null) => invoke('pick_file', { folder, label: L('도면과 모델', 'Drawings and models'), kinds: [...KINDS, ...SHAPES] });
export const read = async (path) => base64(new Uint8Array(await invoke('read_file', { path })));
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
  const open = [...app.paths].find(([, p]) => p === path);
  if (open) { app.run(`doc-${open[0]}`); return; }
  let data;
  try { data = await read(path); } catch (e) { say(problem(e), true); invoke('remember_file', { path, keep: false }); app.recent?.(); return; }
  if (SHAPES.includes(path.split('.').pop().toLowerCase())) { if (!(await app.solid.open(base(path), data, path))) return; } else { if (!app.openFile(base(path), data)) return; app.paths.set(app.state.tab, path); }
  invoke('remember_file', { path, keep: true });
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
  const given = async () => { for (const path of await invoke('startup_files')) await openPath(app, path); };
  await T.event.listen('files-given', given);
  own().onResized(async () => { const b = $('[data-act=win-max]'); if (b) b.innerHTML = icon((await own().isMaximized()) ? 'winrestore' : 'winmax'); fitWindow(); });
  fitWindow();
  invoke('window_ready');
  await given();
}
