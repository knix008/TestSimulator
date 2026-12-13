// The Tauri JavaScript API as Tauri itself puts it in every window of the desktop app
// (app.withGlobalTauri in src-tauri/tauri.conf.json): window.__TAURI__.core, .event, .window,
// .webview, .dpi and the dialog plugin's .dialog. No npm package is needed.
//
// Every export looks the API up when it is called, so importing this module in the web build or in
// the unit tests (no __TAURI__ there) costs nothing; only the desktop app calls them.

const api = (name) => {
  const part = globalThis.__TAURI__?.[name];
  if (!part) throw new Error(`The Tauri API "${name}" is not available here`);
  return part;
};

export const invoke = (command, args) => api('core').invoke(command, args);
export const convertFileSrc = (path, protocol) => api('core').convertFileSrc(path, protocol);
export const listen = (event, handler) => api('event').listen(event, handler);
/** Only events for this window (emitTo its label) and events for every window (emit), never ones sent to another window. */
export const listenHere = (event, handler) => api('webviewWindow').getCurrentWebviewWindow().listen(event, handler);
export const emitTo = (target, event, payload) => api('event').emitTo(target, event, payload);
export const getCurrentWindow = () => api('window').getCurrentWindow();
export const getCurrentWebview = () => api('webview').getCurrentWebview();
export const openDialog = (options) => api('dialog').open(options);
export const saveDialog = (options) => api('dialog').save(options);

/** `new LogicalSize(width, height)`: Tauri's own class (a constructor that returns an object gives that object). */
export function LogicalSize(width, height) {
  const Size = globalThis.__TAURI__?.dpi?.LogicalSize ?? api('window').LogicalSize;
  return new Size(width, height);
}
