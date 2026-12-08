// The Tauri JavaScript API as Tauri itself puts it in every window of the desktop app
// (app.withGlobalTauri in src-tauri/tauri.conf.json): window.__TAURI__.core, .event, .window,
// .webview, .webviewWindow and the dialog plugin's .dialog. No npm package is needed.

/** A part of the Tauri API by name ('core', 'event', 'window', 'webview', 'webviewWindow', 'dialog'). */
export async function tauriApi(name) {
  const part = globalThis.__TAURI__?.[name];
  if (!part) throw new Error(`The Tauri API "${name}" is not available here`);
  return part;
}
