import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal.jsx';
import { IconPrint, IconPrev, IconNext, IconCancel } from './Icons.jsx';
import { NumberStepper } from './Stepper.jsx';
import {
  clampPreviewIndex, pagesForScope, choosePrinter, clampCopies, PRINT_ORIENTATIONS,
  planSheets, renderPreviewSheet, chunkSheets,
  printSetupOf, settingsForPrintSetup, PAPER_SIZES, PRINT_PAPERS, PRINT_SCALE_MODES, PRINT_PER_SHEET,
  PRINT_COLORS, PRINT_DUPLEX, MARGIN_MIN, MARGIN_MAX, SCALE_MIN, SCALE_MAX,
} from '../lib/print.js';

const mm = (v) => String(Math.round(v * 10) / 10);

// The print window: what to print (all, the page on screen, or a range), the
// page setup (paper, margins, scale, pages per sheet, colour, two-sided,
// order) and — on the desktop — the printer and copies. The preview beside the
// options shows each finished sheet exactly as it will come out of the
// printer; the same sheets are what gets printed (lib/print.js).
//
// On the desktop it is a window of its own (windowName), so it can be moved
// anywhere, outside the program too; the web build shows it in the page. The
// program guide prints from this same dialog, in a window that is already its
// own (`host`, see GuidePrint.jsx).
export default function PrintDialog({
  open, doc, numPages, pageNumber, rotation = 0,
  settings, onChange, onPrint, onClose, busy, listPrinters = null, printerPaper = null,
  host = null,
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState(settings.printScope || 'all');
  const [custom, setCustom] = useState('');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const [plan, setPlan] = useState(null);
  const canvasRef = useRef(null);
  // Desktop: the printer, copies and two-sided printing are chosen here, and
  // the print button sends the job straight to that printer.
  const direct = typeof listPrinters === 'function';
  const [printers, setPrinters] = useState({ printers: [], default: null, loading: direct });
  const [printer, setPrinter] = useState('');
  const [copies, setCopies] = useState(1);
  const [orientation, setOrientation] = useState(settings.printOrientation || 'auto');
  const setup = useMemo(() => printSetupOf(settings), [settings]);
  const [defaultPaper, setDefaultPaper] = useState(null);

  useEffect(() => {
    if (!open || !direct) return undefined;
    let alive = true;
    setPrinters((p) => ({ ...p, loading: true }));
    setOrientation(settings.printOrientation || 'auto');
    listPrinters()
      .then((res) => {
        if (!alive) return;
        const list = { printers: res?.printers || [], default: res?.default || null };
        setPrinters({ ...list, loading: false });
        setPrinter(choosePrinter(settings.printPrinter, list));
      })
      .catch(() => { if (alive) setPrinters({ printers: [], default: null, loading: false }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, direct]);

  // The paper the chosen printer uses by default, for "printer's default paper".
  useEffect(() => {
    if (!open || typeof printerPaper !== 'function' || !printer) { setDefaultPaper(null); return undefined; }
    let alive = true;
    printerPaper(printer)
      .then((p) => { if (alive) setDefaultPaper(p && p.width > 0 && p.height > 0 ? p : null); })
      .catch(() => { if (alive) setDefaultPaper(null); });
    return () => { alive = false; };
  }, [open, printer, printerPaper]);

  useEffect(() => {
    if (!open) return;
    setScope(settings.printScope || 'all');
    setCustom((prev) => prev || `${pageNumber}`);
    setPreviewIndex(0);
  }, [open, settings.printScope, pageNumber]);

  const selection = useMemo(
    () => pagesForScope({ scope, custom, pageNumber, numPages }),
    [scope, custom, pageNumber, numPages]
  );

  const pages = selection.pages;
  const invalid = scope === 'custom' && !!selection.error;
  const count = pages.length;
  const sheetCount = chunkSheets(pages, setup.perSheet).length;
  const safeIndex = clampPreviewIndex(previewIndex, sheetCount);

  // The sheets: which pages go on each, the paper and its orientation.
  useEffect(() => {
    if (!open || !doc || !count) { setPlan(null); return undefined; }
    let alive = true;
    planSheets({ doc, pages, rotation, setup, printerPaper: defaultPaper, orientation })
      .then((p) => { if (alive) setPlan(p); })
      .catch(() => { if (alive) setPlan(null); });
    return () => { alive = false; };
  }, [open, doc, pages, count, rotation, setup, defaultPaper, orientation]);

  useEffect(() => {
    setPreviewIndex((i) => clampPreviewIndex(i, sheetCount));
  }, [sheetCount]);

  useEffect(() => {
    if (!open || !doc || !plan || !canvasRef.current) {
      setPreviewing(false);
      return undefined;
    }
    let cancelled = false;
    setPreviewing(true);
    (async () => {
      try {
        await renderPreviewSheet({ doc, plan, index: safeIndex, rotation, canvas: canvasRef.current });
      } catch { /* the pane stays empty; printing still works */ }
      if (!cancelled) setPreviewing(false);
    })();
    return () => { cancelled = true; };
  }, [open, doc, plan, safeIndex, rotation]);

  if (!open) return null;

  const choose = (next) => {
    setScope(next);
    onChange({ ...settings, printScope: next });
  };
  const changeSetup = (patch) => {
    onChange({ ...settings, ...settingsForPrintSetup({ ...setup, ...patch }) });
  };

  const noPrinter = direct && !printers.loading && !printer;

  const submit = (viaSystem = false) => {
    if (invalid || !count || busy) return;
    if (direct && !viaSystem) {
      if (!printer) return;
      onChange({ ...settings, printScope: scope, printPrinter: printer, printOrientation: orientation });
      onPrint({
        pages, scope, printer, copies: clampCopies(copies), orientation, setup, printerPaper: defaultPaper,
      });
      return;
    }
    onChange({ ...settings, printScope: scope, printOrientation: orientation });
    onPrint(direct
      ? { pages, scope, viaSystem: true, orientation, setup, printerPaper: defaultPaper }
      : { pages, scope, orientation, setup });
  };

  const OPTIONS = [
    { id: 'all', label: t('print.all'), hint: t('print.allHint', { n: numPages }) },
    { id: 'current', label: t('print.current'), hint: t('print.currentHint', { n: pageNumber }) },
    { id: 'custom', label: t('print.custom'), hint: t('print.customHint') },
  ];
  const paperLabel = (id) => {
    if (id === 'default') {
      return defaultPaper
        ? t('print.paperDefaultIs', { w: mm(defaultPaper.width), h: mm(defaultPaper.height) })
        : t('print.paperDefault');
    }
    const [w, h] = PAPER_SIZES[id];
    return t('print.paperSize', { name: id, w: mm(w), h: mm(h) });
  };
  const nup = setup.perSheet > 1;
  const previewPages = plan?.groups?.[safeIndex] || [];

  return (
    <Modal
      open
      windowName="print"
      host={host}
      title={t('print.title')}
      icon={IconPrint}
      onClose={onClose}
      width={940}
      className="print-modal"
      closeLabel={t('common.cancel')}
      footer={(
        <>
          <span className="print-count">
            {invalid ? '' : (nup ? t('print.willPrintSheets', { n: count, sheets: sheetCount }) : t('print.willPrint', { n: count }))}
          </span>
          <div className="spacer" />
          {direct ? (
            <button
              className="btn"
              onClick={() => submit(true)}
              disabled={invalid || !count || busy}
              title={t('print.viaSystemTip')}
            >
              <IconPrint size={16} />{t('print.viaSystem')}
            </button>
          ) : null}
          <button className="btn" onClick={onClose}><IconCancel size={16} />{t('common.cancel')}</button>
          <button
            className="btn primary"
            onClick={() => submit(false)}
            disabled={invalid || !count || busy || (direct && (printers.loading || noPrinter))}
            data-autofocus
          >
            <IconPrint size={16} />{busy ? t('print.working') : t('print.print')}
          </button>
        </>
      )}
    >
      <div className="print-layout">
        <div className="print-options">
          <div className="print-scopes" role="radiogroup" aria-label={t('print.range')}>
            {OPTIONS.map((opt) => (
              <label key={opt.id} className={`print-scope${scope === opt.id ? ' active' : ''}`}>
                <input
                  type="radio"
                  name="print-scope"
                  checked={scope === opt.id}
                  onChange={() => choose(opt.id)}
                />
                <span className="print-scope-text">
                  <span className="print-scope-label">{opt.label}</span>
                  <span className="print-scope-hint">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>

          {scope === 'custom' ? (
            <label className="field">
              <span className="field-label">{t('print.rangeLabel')}</span>
              <input
                className="input"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                placeholder={t('print.rangePlaceholder')}
                title={t('print.rangePlaceholder')}
              />
            </label>
          ) : null}

          {invalid ? <p className="field-error">{t(selection.error, { max: numPages })}</p> : null}

          {direct ? (
            <div className="print-device">
              <label className="field">
                <span className="field-label">{t('print.printer')}</span>
                <select
                  className="input"
                  value={printer}
                  onChange={(e) => setPrinter(e.target.value)}
                  disabled={printers.loading || !printers.printers.length}
                  aria-label={t('print.printer')}
                  data-print-printer
                >
                  {printers.loading ? <option value="">{t('print.loadingPrinters')}</option> : null}
                  {!printers.loading && !printers.printers.length ? <option value="">{t('print.noPrinters')}</option> : null}
                  {printers.printers.map((p) => (
                    <option key={p} value={p}>{p === printers.default ? `${p} ${t('print.defaultMark')}` : p}</option>
                  ))}
                </select>
              </label>
              {noPrinter ? <p className="field-error">{t('print.noPrinters')}</p> : null}
            </div>
          ) : null}

          <fieldset className="print-setup" data-print-setup>
            <legend className="print-setup-title">{t('print.pageSetup')}</legend>
            <div className="print-setup-grid">
              <label className="field print-paper-field">
                <span className="field-label">{t('print.paper')}</span>
                <select
                  className="input"
                  value={setup.paper}
                  onChange={(e) => changeSetup({ paper: e.target.value })}
                  aria-label={t('print.paper')}
                  data-print-paper
                >
                  {PRINT_PAPERS.map((id) => <option key={id} value={id}>{paperLabel(id)}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">{t('print.orientation')}</span>
                <select
                  className="input"
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value)}
                  aria-label={t('print.orientation')}
                  data-print-orientation
                >
                  {PRINT_ORIENTATIONS.map((o) => (
                    <option key={o} value={o}>{t(`print.orient.${o}`)}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">{t('print.perSheet')}</span>
                <select
                  className="input"
                  value={setup.perSheet}
                  onChange={(e) => changeSetup({ perSheet: Number(e.target.value) })}
                  aria-label={t('print.perSheet')}
                  data-print-per-sheet
                >
                  {PRINT_PER_SHEET.map((n) => <option key={n} value={n}>{t('print.perSheetValue', { n })}</option>)}
                </select>
              </label>

              <div className="field" data-print-margin>
                <span className="field-label">{t('print.margin')}</span>
                <NumberStepper
                  min={MARGIN_MIN}
                  max={MARGIN_MAX}
                  value={setup.margin}
                  format={(n) => t('print.marginValue', { n })}
                  onChange={(n) => changeSetup({ margin: n })}
                  label={t('print.margin')}
                />
              </div>
              <label className="field">
                <span className="field-label">{t('print.color')}</span>
                <select
                  className="input"
                  value={setup.color}
                  onChange={(e) => changeSetup({ color: e.target.value })}
                  aria-label={t('print.color')}
                  data-print-color
                >
                  {PRINT_COLORS.map((c) => <option key={c} value={c}>{t(`print.colorMode.${c}`)}</option>)}
                </select>
              </label>

              <label className="field">
                <span className="field-label">{t('print.scale')}</span>
                <select
                  className="input"
                  value={nup ? 'fit' : setup.scaleMode}
                  onChange={(e) => changeSetup({ scaleMode: e.target.value })}
                  disabled={nup}
                  title={nup ? t('print.scaleNup') : undefined}
                  aria-label={t('print.scale')}
                  data-print-scale-mode
                >
                  {PRINT_SCALE_MODES.map((m) => <option key={m} value={m}>{t(`print.scaleMode.${m}`)}</option>)}
                </select>
              </label>
              <div className="field" data-print-scale>
                <span className="field-label">{t('print.scaleMode.custom')}</span>
                <NumberStepper
                  min={SCALE_MIN}
                  max={SCALE_MAX}
                  step={5}
                  value={setup.scale}
                  format={(n) => t('print.scaleValue', { n })}
                  onChange={(n) => changeSetup({ scale: n, scaleMode: 'custom' })}
                  label={t('print.scale')}
                  disabled={nup || setup.scaleMode !== 'custom'}
                />
              </div>

              {direct ? (
                <label className="field">
                  <span className="field-label">{t('print.duplex')}</span>
                  <select
                    className="input"
                    value={setup.duplex}
                    onChange={(e) => changeSetup({ duplex: e.target.value })}
                    aria-label={t('print.duplex')}
                    data-print-duplex
                  >
                    {PRINT_DUPLEX.map((d) => <option key={d} value={d}>{t(`print.duplexMode.${d}`)}</option>)}
                  </select>
                </label>
              ) : <span />}

              {direct ? (
                <div className="field" data-print-copies>
                  <span className="field-label">{t('print.copies')}</span>
                  <NumberStepper
                    min={1}
                    max={99}
                    value={clampCopies(copies)}
                    format={(n) => t('print.copiesValue', { n })}
                    onChange={setCopies}
                    label={t('print.copies')}
                  />
                </div>
              ) : null}
              <label className="check print-reverse">
                <input
                  type="checkbox"
                  checked={setup.reverse}
                  onChange={(e) => changeSetup({ reverse: e.target.checked })}
                  data-print-reverse
                />
                <span>{t('print.reverse')}</span>
              </label>
            </div>
          </fieldset>

          <p className="capture-note">{direct ? t('print.noteDirect') : t('print.note')}</p>
        </div>

        <aside className="print-preview" aria-label={t('print.preview')}>
          <div className="print-preview-label">{t('print.preview')}</div>
          <div className={`print-preview-sheet${previewing ? ' busy' : ''}`}>
            {count ? (
              <canvas ref={canvasRef} className="print-preview-canvas" data-print-preview />
            ) : (
              <p className="print-preview-empty">{t('print.previewEmpty')}</p>
            )}
          </div>
          <div className="print-preview-nav">
            <button
              className="icon-btn"
              type="button"
              disabled={!sheetCount || safeIndex <= 0}
              onClick={() => setPreviewIndex((i) => clampPreviewIndex(i - 1, sheetCount))}
              title={t('toolbar.prevPage')}
              aria-label={t('toolbar.prevPage')}
            >
              <IconPrev size={16} />
            </button>
            <span className="print-preview-page">
              {sheetCount && previewPages.length
                ? t('print.previewSheet', { pages: previewPages.join(', '), index: safeIndex + 1, total: sheetCount })
                : '—'}
            </span>
            <button
              className="icon-btn"
              type="button"
              disabled={!sheetCount || safeIndex >= sheetCount - 1}
              onClick={() => setPreviewIndex((i) => clampPreviewIndex(i + 1, sheetCount))}
              title={t('toolbar.nextPage')}
              aria-label={t('toolbar.nextPage')}
            >
              <IconNext size={16} />
            </button>
          </div>
        </aside>
      </div>
    </Modal>
  );
}
