// The print window of the web version: a browser window of its own. The window that asked for it
// holds what to print (ui/printwindow.js, openPrint).
import { drawInWindow } from './ui/dialog.js';
import { renderPrint } from './ui/printwindow.js';
import { t } from './i18n.js';

const id = new URLSearchParams(location.search).get('job');
let job = null;
try { job = globalThis.opener?.__mysecuritycheckerPrintJobs?.[id] ?? null; } catch { /* the opener is gone */ }
document.documentElement.classList.add('is-dialog-window', 'is-print-page');
document.title = `MySecurityChecker — ${t('print.title')}`;
if (job) {
  drawInWindow({ drag: () => {}, ready: () => {} });
  renderPrint(structuredClone(job)).then(() => globalThis.close());
} else globalThis.close();
