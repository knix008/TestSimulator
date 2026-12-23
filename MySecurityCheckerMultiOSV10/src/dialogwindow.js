// A dialog in a window of its own (desktop). Rust opened this window with
// window.__MYSECCHECK_DIALOG__ = { id, kind, params, owner, width, height, fixed }: this page draws
// that dialog filling the window, sizes the window to it and shows it, and when the dialog is done
// sends its answer to the owner window ("dialog-result") and closes.
import { drawInWindow, renderAlert, renderConfirm, renderForm } from './ui/dialog.js';
import { renderPrint } from './ui/printwindow.js';
import { dialogKinds, renderDialogKind } from './dialogs/open.js';
import { setupSatellite } from './satellite.js';
import { ctx, loadScan, loadState } from './context.js';
import { onNews } from './core.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const spec = window.__MYSECCHECK_DIALOG__;
let sent = false;
async function finish(result) {
  if (sent) return;
  sent = true;
  const [{ emitTo }, { getCurrentWindow }] = await Promise.all([tauriApi('event'), tauriApi('window')]);
  await emitTo(spec.owner, 'dialog-result', { id: spec.id, result: result ?? null }).catch(() => {});
  await getCurrentWindow().destroy();
}

async function main() {
  document.documentElement.classList.add('is-dialog-window');
  // Alt+F4 or the taskbar: the same as Cancel.
  const { getCurrentWindow } = await tauriApi('window');
  getCurrentWindow().onCloseRequested((event) => { event.preventDefault(); finish('cancel'); });
  const p = spec.params ?? {};
  const simple = { confirm: renderConfirm, alert: renderAlert, form: renderForm, print: renderPrint }[spec.kind];
  await setupSatellite();
  if (!simple) onNews((news) => { if (news.some((n) => n.type === 'changed')) { loadState(); if (ctx.data) loadScan(ctx.data.scan.id); } });
  drawInWindow({
    drag: () => native.windowDrag(),
    minimize: () => native.windowCommand('minimize'),
    // Fixed dialogs keep their size; the others take the height of their content.
    ready: (box) => {
      const height = spec.fixed ? spec.height : Math.ceil(box.getBoundingClientRect().height);
      native.fitDialogWindow(spec.owner, spec.width, height).catch(() => {});
    },
  });
  if (simple) await finish(await simple(p));
  else if (dialogKinds().includes(spec.kind)) await finish(await renderDialogKind(spec.kind, p));
  else await finish(null);
}

main().catch((error) => { console.error(error); finish('cancel'); });
