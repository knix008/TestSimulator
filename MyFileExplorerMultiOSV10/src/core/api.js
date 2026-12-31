// The only door to the Rust side.
const tauri = window.__TAURI__;

export const invoke = tauri.core.invoke;

/** Events meant for this window only; a global listener would hear every window's. */
export function on(event, handler) {
  return tauri.webviewWindow.getCurrentWebviewWindow().listen(event, ({ payload }) => handler(payload));
}
