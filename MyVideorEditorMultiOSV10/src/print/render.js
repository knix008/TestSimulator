// The render window (desktop, label "render-<n>", opened by lib.rs open_render_window for the print
// window's Print and Save as PDF): takes its job, puts the document in place of this page, lays it out in
// sheets with the page setup (paginate.js, the same layout as the print window's preview) and then
//   direct — prints the sheets straight to the job's printer, no dialog (the print window's Print button);
//   pdf    — writes them to the job's path (a file printer, or Save as PDF);
//   dialog — shows itself and opens the system print dialog (no printer list: not Windows).
// It answers the main window with the event `render-done`: { ok, pages, error? }.
import * as native from '../platform/native.js';
import { getCurrentWindow } from '../platform/tauriapi.js';
import { layoutPages, mountDoc } from './paginate.js';

const done = (answer) => native.emitTo('main', 'render-done', answer).catch(() => {});

async function run() {
  const job = await native.invoke('take_render_job');
  if (!job) return done({ ok: false, error: 'no job' });
  mountDoc(document, job.html);
  const pages = await layoutPages(document, job.setup, job.meta ?? {}, { preview: false });
  // The job's own CSS (the paper's size, grey) after the layout's.
  const extra = new CSSStyleSheet();
  extra.replaceSync(String(job.css ?? ''));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, extra];
  // Two frames: the sheets are painted before they are captured.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  window.__myvideoeditorRender = { pages, mode: job.mode };
  const printJob = { printer: job.printer ?? '', copies: job.copies ?? 1, widthMm: job.widthMm ?? 210, heightMm: job.heightMm ?? 297, pageRanges: job.pageRanges ?? '' };
  if (job.mode === 'direct') {
    await native.invoke('print_direct', { job: printJob });
    return done({ ok: true, pages });
  }
  if (job.mode === 'pdf') {
    await native.invoke('print_pages_to_pdf', { job: printJob, path: job.path });
    return done({ ok: true, pages });
  }
  const win = getCurrentWindow();
  await win.show();
  await win.setFocus().catch(() => {});
  done({ ok: true, pages, shown: true });
  await native.invoke('print_window');
  return undefined;
}

run().catch((error) => done({ ok: false, error: native.errorText(error) }));
