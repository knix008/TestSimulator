// Printing the help documents (the user's guide, the tutorial document) through the print window.
//
// requestDocPrint — in the document window (viewer.js): the page's printable HTML goes over a
//   BroadcastChannel to the main window (every window of the app shares the origin).
// installPrinting — in the main window (app.js): opens the print window (popup "print", owned by the
//   document's own window on the desktop so it stays in front of it), hands it the document and the
//   printers (print-content), and prints what it asks for (print-run): straight to the chosen printer with
//   no dialog, or a PDF for a file printer — through a render window (render.js) — then answers print-done.
//   The web build has no printer list: the browser's print dialog prints the same sheets.
import { layoutPages, mountDoc, printableHtml, standardsFrame } from './paginate.js';

export const PRINT_CHANNEL = 'myvideoeditor-print';
const NO_PRINTERS = { printers: [], defaultPrinter: '', filePrinters: [] };

/**
 * Asks the main window to print the document at `url` (its print window opens). Resolves false when no
 * main window answers (a document page open on its own) — the caller then prints as the browser does.
 */
export async function requestDocPrint({ url, title, owner = null, rect = null }) {
  if (typeof BroadcastChannel !== 'function') return false;
  let html;
  try {
    html = printableHtml(await (await fetch(url)).text(), url);
  } catch {
    return false;
  }
  const channel = new BroadcastChannel(PRINT_CHANNEL);
  const answered = new Promise((resolve) => {
    channel.onmessage = (event) => { if (event.data?.type === 'print-doc-ack') resolve(true); };
    setTimeout(() => resolve(false), 1500);
  });
  channel.postMessage({ type: 'print-doc', html, url, title: String(title ?? ''), owner, rect });
  const ok = await answered;
  channel.close();
  return ok;
}

/** The main window's side. `host`: { popups, native, desktop, notify, t, dark() }. Returns the test hook. */
export function installPrinting({ popups, native, desktop, notify, t, dark = () => false }) {
  /** The document being printed: { html, title, url } (null: none). */
  let source = null;
  let printing = false;

  const listPrinters = () => (desktop ? native.invoke('list_printers').catch(() => NO_PRINTERS) : Promise.resolve(NO_PRINTERS));

  async function open(doc, { owner = null, rect = null } = {}) {
    if (printing) return null;
    await popups.close('print');
    source = { html: doc.html, title: doc.title || 'MyVideoEditor', url: doc.url ?? '' };
    const result = await popups.open('print', { title: source.title }, { owner, ownerRect: rect });
    return result;
  }

  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(PRINT_CHANNEL);
    channel.onmessage = (event) => {
      const data = event.data;
      if (data?.type !== 'print-doc' || typeof data.html !== 'string') return;
      channel.postMessage({ type: 'print-doc-ack' });
      open(data, { owner: data.owner ?? null, rect: data.rect ?? null }).catch(() => {});
    };
  }

  popups.on('print-content', async () => {
    if (!source) return;
    const printers = await listPrinters();
    await popups.post('print', { type: 'print-content', html: source.html, title: source.title, printers });
  });

  popups.on('print-run', (job) => runPrint(job));

  /** A render window does the job; resolves with its answer (render-done). */
  async function renderJob(job) {
    let settle;
    const answer = new Promise((resolve) => { settle = resolve; });
    const unlisten = await native.listen('render-done', (message) => settle(message ?? {}));
    const timer = setTimeout(() => settle({ ok: false, error: t('print.noAnswer') }), 180000);
    try {
      await native.invoke('open_render_window', { job, dark: dark() });
      return await answer;
    } finally {
      clearTimeout(timer);
      unlisten();
      // The dialog's window stays with its pages until the user closes it; the others go at once.
      if (job.mode !== 'dialog') await native.invoke('close_render_window').catch(() => {});
    }
  }

  /** The web build: the same sheets in a hidden frame, and the browser's print dialog. */
  async function printInPage(job) {
    const frame = document.createElement('iframe');
    frame.title = 'print';
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '900px', height: '1000px', border: '0' });
    document.body.append(frame);
    const doc = standardsFrame(frame);
    mountDoc(doc, source.html);
    await layoutPages(doc, job.setup, job.meta ?? {}, { preview: false });
    const extra = new frame.contentWindow.CSSStyleSheet();
    extra.replaceSync(String(job.css ?? ''));
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, extra];
    const remove = () => setTimeout(() => frame.remove(), 1000);
    frame.contentWindow.addEventListener('afterprint', remove, { once: true });
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 120000);
  }

  /**
   * The print window's Print (job.mode "direct") or Save as PDF ("pdf"): `job` = { mode, css, setup, meta,
   * printer, copies, widthMm, heightMm, pageRanges }.
   */
  async function runPrint(job) {
    if (printing || !source) return;
    printing = true;
    try {
      let mode = job.mode === 'pdf' ? 'pdf' : 'direct';
      if (!desktop) mode = 'browser';
      else if (mode === 'direct') {
        const list = await listPrinters();
        if (!list.printers.length || !job.printer) mode = 'dialog';
        else if (list.filePrinters.includes(job.printer)) mode = 'pdf';
      }
      if (mode === 'browser') {
        await printInPage(job);
      } else {
        let path = '';
        if (mode === 'pdf') {
          path = await native.chooseSavePath(`${source.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'MyVideoEditor'}.pdf`, ['pdf']);
          if (!path) {
            await popups.post('print', { type: 'print-done', ok: false, error: t('print.cancelled'), keep: true });
            return;
          }
        }
        const answer = await renderJob({ ...job, mode, path, html: source.html, title: source.title });
        if (!answer?.ok) throw new Error(answer?.error || t('print.failed'));
        if (mode === 'pdf') notify('success', t('print.saved', { name: String(path).split(/[\\/]/).pop() }));
        else if (mode === 'direct') notify('success', t('print.printedTo', { printer: job.printer }));
      }
      await popups.post('print', { type: 'print-done', ok: true });
    } catch (error) {
      await popups.post('print', { type: 'print-done', ok: false, error: native.errorText(error), keep: true });
    } finally {
      printing = false;
    }
  }

  return { open, runPrint, source: () => source, busy: () => printing };
}
