// Printing a document (user's guide / tutorial) through the same independent print window
// as slides: printer, copies, paper, preview; Print = straight to the printer; PDF.
import { t } from '../core/i18n.js';
import { openDialog, toast, alertBox } from '../editor/dialogs.js';
import { h, select, numField, seg } from '../editor/controls.js';
import * as P from './platform.js';

const PAPERS = { a4: [210, 297], letter: [215.9, 279.4] };

export async function openDocPrint(title, html, base = '') {
  let printers = { printers: [], defaultPrinter: '', filePrinters: [], direct: false };
  if (P.isDesktop) { try { printers = await P.invoke('list_printers'); } catch { /* */ } }
  const job = { printer: printers.defaultPrinter || '', copies: 1, paper: 'a4', orient: 'portrait' };
  const mm = () => { let [w, hh] = PAPERS[job.paper]; if (job.orient === 'landscape') [w, hh] = [hh, w]; return { w, h: hh }; };
  // lazy pictures never load inside a print job: everything eager, absolute URLs
  const abs = new URL(base, location.href).href;
  const clean = html.replace(/loading="lazy"/g, '').replace(/<img src="(?!https?:|data:)([^"]+)"/g, (m, src) => `<img src="${new URL(src, abs).href}"`);
  const preview = h('div', { class: 'print-preview', style: 'height:600px' });
  const drawPreview = () => {
    const m = mm();
    preview.innerHTML = '';
    const page = h('div', { class: 'pp-page help-content', style: `width:${m.w}mm;min-height:${m.h}mm;padding:15mm;box-sizing:border-box;color:#111;background:#fff;transform-origin:top center;transform:scale(.75)`, html: clean });
    preview.appendChild(page);
  };
  const F = (label, ...c) => h('div', { class: 'dlg-row', style: 'grid-template-columns:110px 1fr' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...c));
  const side = h('div', { class: 'print-settings' },
    F(t('pr.printer'), P.isDesktop && printers.direct ? select([{ value: '', label: t('pr.default') }, ...printers.printers.map((p) => ({ value: p, label: p }))], job.printer, (v) => { job.printer = v; }) : h('span', { class: 'dlg-hint', text: t('pr.systemDialog') })),
    F(t('pr.copies'), numField(1, { min: 1, max: 99, onChange: (v) => { job.copies = v; } })),
    F(t('pr.paper'), select([{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }], 'a4', (v) => { job.paper = v; drawPreview(); })),
    F(t('pr.orientation'), seg([{ value: 'portrait', label: t('pr.portrait') }, { value: 'landscape', label: t('pr.landscape') }], 'portrait', (v) => { job.orient = v; drawPreview(); })),
  );
  const mount = () => {
    const doc = ctx.el.ownerDocument;
    const m = mm();
    const sheet = doc.createElement('div');
    sheet.className = 'print-sheet help-content';
    sheet.style.display = 'none';
    sheet.innerHTML = clean;
    const css = doc.createElement('style');
    css.textContent = `@page{size:${m.w}mm ${m.h}mm;margin:15mm}@media print{html,body{background:#fff!important;color:#111!important;height:auto!important;overflow:visible!important}body>*:not(.print-sheet){display:none!important}.print-sheet{display:block!important;color:#111}.print-sheet img{max-width:100%;break-inside:avoid}.print-sheet h2{break-after:avoid}}`;
    doc.head.appendChild(css);
    doc.body.appendChild(sheet);
    return () => { sheet.remove(); css.remove(); };
  };
  const waitImgs = async () => Promise.all([...ctx.el.ownerDocument.querySelectorAll('.print-sheet img')].map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; setTimeout(r, 4000); }))));
  const pjob = () => { const m = mm(); return { printer: job.printer, copies: job.copies, widthMm: m.w, heightMm: m.h, gray: false }; };
  const ctx = openDialog({ id: 'print', title: `${t('pr.title')} — ${title}`, icon: 'print', size: 'xxl', className: 'print-dialog-box', body: h('div', { class: 'print-layout' }, side, preview), buttons: [
    { label: t('pr.systemDialog'), icon: 'window', left: true, action: async () => { const un = mount(); await waitImgs(); ctx.el.ownerDocument.defaultView.print(); un(); return false; } },
    { label: t('btn.cancel'), value: null },
    { label: t('pr.toPdf'), icon: 'pdf', action: async () => {
      const un = mount(); await waitImgs();
      try {
        if (P.isDesktop && ctx.el.ownerDocument !== document) {
          const path = await P.pickSavePath(`${title}.pdf`, P.FILTERS.pdf);
          if (!path) return false;
          await P.invoke('print_pdf', { label: 'dialog-print-overlay', job: pjob(), path });
          toast(t('dlg.exported', { path }), { kind: 'ok' });
        } else ctx.el.ownerDocument.defaultView.print();
      } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return false; } finally { un(); }
      return false;
    } },
    { label: t('btn.print'), icon: 'print', primary: true, action: async () => {
      const un = mount(); await waitImgs();
      try {
        if (P.isDesktop && printers.direct && ctx.el.ownerDocument !== document) { await P.invoke('print_direct', { label: 'dialog-print-overlay', job: pjob() }); toast(t('pr.done'), { kind: 'ok' }); }
        else ctx.el.ownerDocument.defaultView.print();
      } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return false; } finally { un(); }
    } },
  ] });
  ctx.body.style.padding = '0';
  setTimeout(drawPreview, 60);
}
