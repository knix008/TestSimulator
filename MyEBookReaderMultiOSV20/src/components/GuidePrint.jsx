import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import PrintDialog from './PrintDialog.jsx';
import Modal from './Modal.jsx';
import { IconPrint } from './Icons.jsx';
import { ErrorDialog, ProgressDialog } from './Dialogs.jsx';
import { api, isDesktop } from '../lib/platform.js';
import { applyFontSettings, applyTheme, loadSettingsSync, writePrintSettings } from '../lib/settings.js';
import { clampCopies, printViaBrowser, renderSheetsForPrint } from '../lib/print.js';
import { openGuideDocument } from '../lib/guide-doc.js';

export const GUIDE_PRINT = 'dialog-guide-print';
// The guide's page shows what is written here (doc/guide.js).
export const GUIDE_NOTICE_KEY = 'myebookreader-guide-notice';

function closeWindow() {
  if (isDesktop) api.win.popoutClose(GUIDE_PRINT).catch(() => {});
  else window.close();
}

// The print window of the program guide: the very window books are printed
// from, with the guide's pages in it. It is a page of its own, opened by the
// guide and owned by its window, so the main window has no part in it.
export default function GuidePrint({ page, at }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(loadSettingsSync);
  const [guide, setGuide] = useState(null);       // { doc, title, pageNumber }
  const [failed, setFailed] = useState('');
  const [task, setTask] = useState(null);
  const [error, setError] = useState(null);
  const host = useMemo(() => ({ win: window, label: GUIDE_PRINT }), []);

  useLayoutEffect(() => {
    applyTheme(settings.theme, settings.customThemes);
    applyFontSettings(settings);
    document.documentElement.classList.add('popout-dialog', 'guide-print');
    document.title = `MyEBookReader — ${t('print.title')}`;
  }, [settings, t]);

  useEffect(() => {
    openGuideDocument(page, at).then(setGuide, (err) => setFailed(String(err?.message || err)));
  }, [page, at]);

  const change = useCallback((next) => {
    setSettings(next);
    writePrintSettings(next);
  }, []);

  const print = useCallback(async ({
    pages, printer, copies = 1, orientation = 'auto', viaSystem = false, setup, printerPaper = null,
  }) => {
    const { doc, title } = guide;
    const onProgress = (p) => setTask({ kind: 'printing', name: title, unit: 'count', ...p });
    onProgress({ done: 0, total: 0 });
    let notice = t('status.printed', { n: pages.length });
    try {
      if (isDesktop) {
        const out = await renderSheetsForPrint({ doc, pages, setup, printerPaper, orientation, onProgress });
        const images = out.sheets.map((s) => s.bytes);
        if (viaSystem) {
          // The system's window opens over this one, which has to stay for it.
          await api.printPages({ images, title, paperMm: out.sheet });
          return;
        }
        await api.printTo({
          images,
          printer,
          copies: clampCopies(copies),
          landscape: out.landscape,
          title,
          paper: setup.paper,
          duplex: setup.duplex,
          color: setup.color,
          dpi: out.dpi,
        });
        notice = t('status.printedTo', { n: pages.length, printer });
      } else {
        await printViaBrowser({ doc, pages, title, setup, orientation, onProgress });
      }
      try { localStorage.setItem(GUIDE_NOTICE_KEY, JSON.stringify({ text: notice, at: Date.now() })); } catch { /* not shown */ }
      closeWindow();
    } catch (err) {
      // The printer's own dialog was cancelled: back to this window.
      if (String(err?.message || err).includes('PRINT_CANCELLED')) return;
      setError({ context: 'print', message: String(err?.message || err), details: err?.stack || '', at: Date.now() });
    } finally {
      setTask(null);
    }
  }, [guide, t]);

  if (failed) {
    return (
      <div className="popout-root">
        <Modal open host={host} title={t('print.title')} icon={IconPrint} onClose={closeWindow} closeLabel={t('common.close')}>
          <p className="err-message">{failed}</p>
        </Modal>
      </div>
    );
  }
  if (!guide) return null;
  return (
    <div className="popout-root">
      <PrintDialog
        open
        host={host}
        doc={guide.doc}
        numPages={guide.doc.numPages}
        pageNumber={guide.pageNumber}
        settings={settings}
        onChange={change}
        onPrint={print}
        onClose={closeWindow}
        busy={!!task}
        listPrinters={isDesktop ? api.listPrinters : null}
        printerPaper={isDesktop ? api.printPaper : null}
      />
      <ProgressDialog task={task} />
      <ErrorDialog error={error} onClose={() => setError(null)} />
    </div>
  );
}
