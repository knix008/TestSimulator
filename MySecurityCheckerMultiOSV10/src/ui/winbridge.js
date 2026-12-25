// Dialogs as windows of their own (desktop). runInWindow(kind, params) opens a frameless window
// owned by this one (dialogwindow.js draws the dialog there) and resolves with its answer, which the
// window sends back with the "dialog-result" event before it closes. While it waits, this window is
// dimmed; a click on it brings the dialog forward. In the browser the dialogs stay in the page.
import * as native from '../platform/native.js';
import { tauriApi } from '../platform/tauriapi.js';

// While the tutorial runs, the dialogs it shows stay in the page, below its card.
let kept = false;
export const inPage = (on) => { kept = on; };
export const useWindows = () => native.desktop && !kept;

const pending = new Map();
let listening = null;
let waiting = [];

async function currentWindow() {
  const { getCurrentWebviewWindow } = await tauriApi('webviewWindow');
  return getCurrentWebviewWindow();
}

function ensureListener() {
  listening ??= currentWindow().then((win) => win.listen('dialog-result', (event) => {
    const { id, result } = event.payload ?? {};
    const done = pending.get(id);
    if (!done) return;
    pending.delete(id);
    done(result);
  }));
  return listening;
}

/** The dim layer over this window while a dialog window waits; a click on it focuses the dialog. */
function dim(label, on) {
  waiting = on ? [...waiting, label] : waiting.filter((l) => l !== label);
  let layer = document.querySelector('.window-wait');
  if (!waiting.length) { layer?.remove(); return; }
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'window-wait';
    layer.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      native.focusWindow(waiting[waiting.length - 1]);
    });
    document.body.appendChild(layer);
  }
}

/** Closes the windows of this kind of dialog, as their × does. */
export async function closeWindows(kind) {
  const { WebviewWindow } = await tauriApi('webviewWindow');
  for (const label of waiting.filter((l) => l.startsWith(`dlg-${kind}-`))) await (await WebviewWindow.getByLabel(label))?.close();
}

/**
 * Opens dialog `kind` in its own window and waits for its answer.
 * size: { width, height } (the page fits the height to its content unless fixed), resizable.
 * modeless: this window is not dimmed and stays usable; onOpen(label) once the window is there.
 */
export async function runInWindow(kind, params, { title, width, height, resizable = false, fixed = false, modeless = false, onOpen }) {
  await ensureListener();
  const win = await currentWindow();
  const id = Math.random().toString(36).slice(2, 10);
  const label = `dlg-${kind}-${id}`;
  const answer = new Promise((resolve) => pending.set(id, resolve));
  if (!modeless) dim(label, true);
  try {
    await native.openDialogWindow({ label, owner: win.label, title, width, height, resizable, init: JSON.stringify({ id, kind, params, owner: win.label, title, width, height, fixed }) });
  } catch (error) {
    pending.delete(id);
    dim(label, false);
    throw error;
  }
  onOpen?.(label);
  try {
    return await answer;
  } finally {
    dim(label, false);
  }
}
