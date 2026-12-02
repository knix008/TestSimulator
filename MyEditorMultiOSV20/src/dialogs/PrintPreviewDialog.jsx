// Print preview: the HTML that will be sent to the printer (a rendered
// Markdown / HTML page, a picture, or a numbered listing) is shown as
// separate A4 sheets. For a code listing the toolbar repeats the print
// options (settings › print) so they can be tried on the page. On the
// desktop this dialog fills its own window; Print sends the page to the
// chosen printer. Cancel closes.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Icon } from '../components/Icons';
import { Dialog } from './Dialogs';
import { ContextMenu } from '../components/ContextMenu';
import { buildCodePrintHtmlAsync, buildPagedDocHtml, isPagedPrint, previewFrameHtml, printOptsOf, pageSizePx, PRINT_PAPERS } from '../lib/print';
import { withProgress } from '../lib/progress';
import { isElectron, listPrinters, printHtml } from '../lib/backend';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5];
const PAD = 28;   // the stage colour around the sheets, on every side (px at 100 %)

// A whole HTML document keeps its look; only its <title> (the printout's name) follows the title box.
function withTitle(html, title) {
  const s = String(html || '');
  if (!title) return s;
  const tag = `<title>${String(title).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title>`;
  if (/<title>[\s\S]*?<\/title>/i.test(s)) return s.replace(/<title>[\s\S]*?<\/title>/i, () => tag);
  return /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, (m) => m + tag) : s;
}

// A number with − / + on both sides (the value centred), as everywhere else in the app.
function NumStep({ value, min, max, step = 1, digits = 0, unit, onChange }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, Math.round(v / step) * step)));
  return (
    <span className="print-step">
      <button type="button" disabled={value <= min} onClick={() => set(value - step)} aria-label="−">−</button>
      <span className="print-step-value">{Number(value).toFixed(digits)}</span>
      <button type="button" disabled={value >= max} onClick={() => set(value + step)} aria-label="+">+</button>
      {unit && <span className="print-step-unit">{unit}</span>}
    </span>
  );
}

function printLabels() {
  return {
    print: t('print_title'),
    close: t('cancel'),
    destination: t('print_destination'),
    copies: t('print_copies'),
    color: t('print_color_mode'),
    colorColor: t('print_color_color'),
    colorMono: t('print_color_mono'),
    layout: t('print_layout'),
    portrait: t('print_portrait'),
    landscape: t('print_landscape'),
    noPrinters: t('print_no_printers'),
    printing: t('print_printing'),
    failed: t('print_failed'),
  };
}

export function PrintPreviewDialog({ html: html0, body, header, docCss, title, path, lang, text, lineHtml, code, settings, onPrintOpts, onResult, embedded = false }) {
  useLanguage();
  const stageRef = useRef(null);
  const frameRef = useRef(null);
  const [html, setHtml] = useState(html0);
  // The title line on every sheet (page settings): the file's path, the help's name … — empty prints none.
  const [headTitle, setHeadTitle] = useState(header != null ? header : (path || title || ''));
  const headRef = useRef(headTitle);
  headRef.current = headTitle;
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [pageH, setPageH] = useState(() => pageSizePx(printOptsOf(settings)).h);
  const [printers, setPrinters] = useState([]);
  const [deviceName, setDeviceName] = useState('');
  const [copies, setCopies] = useState(1);
  const [color, setColor] = useState(true);
  const [landscape, setLandscape] = useState(!!settings.printLandscape);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [codeHead, setCodeHead] = useState(headTitle);
  useEffect(() => { if (!code) return undefined; const id = setTimeout(() => setCodeHead(headTitle), 350); return () => clearTimeout(id); }, [code, headTitle]);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const paged = isPagedPrint(html);
  const printed = body == null && !code ? withTitle(html, headTitle.trim()) : html;   // what goes to the printer
  const shown = paged ? previewFrameHtml(printed, PAD) : printed;   // the preview: the sheets centred with the stage colour round them
  const opts = printOptsOf(settings);
  const sheet = pageSizePx(opts);
  const frameW = sheet.w + (paged ? PAD * 2 : 0);   // a paged printout carries its own frame; a whole page is framed by the stage
  useEffect(() => { setLandscape(!!opts.printLandscape); }, [opts.printLandscape]);
  const skipFirst = useRef(true);

  useEffect(() => { setHtml(html0); setHeadTitle(header != null ? header : (path || title || '')); skipFirst.current = true; }, [html0]);   // eslint-disable-line react-hooks/exhaustive-deps
  // A rendered document (Markdown, a picture, the help) is laid out again for the paper, margin and title.
  useEffect(() => {
    if (body == null) return;
    setHtml(buildPagedDocHtml({ title, header: headTitle.trim(), body, opts: printOptsOf(settings), css: docCss || '' }));
  }, [body, docCss, title, headTitle, settings]);
  useEffect(() => {
    let alive = true;
    listPrinters().then((list) => {
      if (!alive) return;
      const rows = Array.isArray(list) ? list : [];
      setPrinters(rows);
      const def = rows.find((p) => p && p.isDefault) || rows[0];
      if (def && def.name) setDeviceName(def.name);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!code || text == null) return undefined;
    if (skipFirst.current) { skipFirst.current = false; return undefined; }   // printDoc already built html0
    let alive = true;
    const nextOpts = printOptsOf(settings);
    const big = String(text).length > 80000 || String(text).split('\n').length > 1500;
    withProgress({ title: t('prog_print'), message: t('prog_print_pages'), detail: title, delay: big ? 0 : 220 }, async ({ report }) => {
      const label = headRef.current.trim();
      const next = await buildCodePrintHtmlAsync({ title, path: label, lang, text, lineHtml, opts: { ...nextOpts, printHeader: nextOpts.printHeader && !!label } }, (v) => report({ value: v }));
      if (alive) setHtml(next);
    }).catch(() => {});
    return () => { alive = false; };
  }, [code, text, title, path, lang, lineHtml, settings, codeHead]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Fit the sheet to the stage (never larger than 100 %) until the user picks a zoom.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !fit) return undefined;
    // A whole sheet in view: as wide and as tall as the stage allows (a one-page printout needs no scroll bar).
    const edge = paged ? 8 : 8 + PAD * 2;   // the stage's own padding (a whole page gets the frame from the stage)
    const apply = () => setZoom(Math.max(0.25, Math.min(1, (el.clientWidth - edge) / frameW, (el.clientHeight - edge) / (pageH < sheet.h * 1.25 + PAD * 2 ? pageH : sheet.h + (paged ? PAD * 2 : 0)))));   // one page: its measured height; more: one sheet
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, landscape, sheet.w, sheet.h, pageH, paged]);

  // The iframe grows with its document so the sheet is as tall as the printout.
  const measure = () => {
    const doc = frameRef.current && frameRef.current.contentDocument;
    if (!doc) return;
    const h = Math.max(doc.documentElement.scrollHeight, (doc.body && doc.body.scrollHeight) || 0, sheet.h + (paged ? PAD * 2 : 0));
    setPageH(h);
  };
  const onLoad = () => {
    measure();
    const doc = frameRef.current && frameRef.current.contentDocument;
    if (!doc) return;
    for (const img of doc.images) {
      if (!img.complete) img.addEventListener('load', measure);
    }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onResult(null); }
      else if (e.key === 'Enter') { e.preventDefault(); go(); }
    };
    doc.addEventListener('keydown', onKey);
  };

  const pickZoom = (z) => { setFit(false); setZoom(z); };
  const stepZoom = (dir, from = zoom) => {
    const i = ZOOMS.reduce((best, z, n) => (Math.abs(z - from) < Math.abs(ZOOMS[best] - from) ? n : best), 0);
    pickZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))]);
  };
  const printOpts = () => ({ deviceName, copies, color, landscape, pageSize: opts.printPaper });
  const go = async () => {
    if (busy) return;
    if (embedded && isElectron) {
      setBusy(true);
      setErr('');
      try {
        const r = await printHtml(printed, t('print_title'), printLabels(), { silent: true, ...printOpts() });
        if (r && r.success === false) { setErr(r.failureReason || t('print_failed')); setBusy(false); return; }
        onResult(null);
      } catch {
        setErr(t('print_failed'));
        setBusy(false);
      }
      return;
    }
    onResult({ print: true, html: printed, ...printOpts() });
  };

  // Ctrl+wheel zooms the sheet (same as the rest of the app).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      stepZoom(e.deltaY < 0 ? 1 : -1, zoomRef.current);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const [pick, setPick] = useState(null);   // { el, items }: the printer / paper list
  const openPick = (e, items) => setPick({ el: e.currentTarget, items });
  const onPickItem = (id) => {
    if (id.startsWith('printer:')) setDeviceName(id.slice(8));
    else if (id.startsWith('paper:') && onPrintOpts) onPrintOpts({ printPaper: id.slice(6) });
  };
  const setOrientation = (next) => { setLandscape(next); if (onPrintOpts) onPrintOpts({ printLandscape: next }); };
  const printerCur = printers.find((p) => p.name === deviceName);
  const printerLabel = printerCur ? (printerCur.displayName || printerCur.name) : t('print_no_printers_short');
  const toggle = (id) => { if (onPrintOpts) onPrintOpts({ [id]: !opts[id] }); };
  const sheetW = frameW;

  return (
    <Dialog title={t('print_title')} icon="print" kind="info" className="print-preview" width={1100} embedded={embedded} onClose={() => onResult(null)} onEnter={go}
      footer={<><button className="btn" disabled={busy} onClick={() => onResult(null)}><Icon name="close" size={14} />{t('cancel')}</button><button className="btn primary" data-autofocus disabled={busy} onClick={go}><Icon name="print" size={14} />{busy ? t('print_printing') : t('print')}</button></>}>
      <div className="print-pv-main">
        {/* left: the printer and the page; right: the preview */}
        <aside className="print-pv-side">
          <section className="print-grp">
            <h4><Icon name="print" size={14} />{t('print_grp_printer')}</h4>
            <label>{t('print_destination')}</label>
            <button type="button" className="print-pick" id="med-printer" onClick={(e) => openPick(e, printers.length
              ? printers.map((p) => ({ id: `printer:${p.name}`, label: p.displayName || p.name, icon: 'print', checked: p.name === deviceName, radio: true, meta: p.isDefault ? t('print_default') : undefined }))
              : [{ id: 'printer:', label: t('print_no_printers'), icon: 'print', disabled: true }])}>
              <Icon name="print" size={14} /><span className="ellipsis">{printerLabel}</span><Icon name="chevronDown" size={12} />
            </button>
            <div className="print-row"><label>{t('print_copies')}</label><NumStep value={copies} min={1} max={99} onChange={setCopies} unit={t('print_copies_unit')} /></div>
            <div className="print-row"><label>{t('print_color_mode')}</label>
            <span className="print-seg" role="group">
              <button type="button" className={color ? 'on' : ''} onClick={() => setColor(true)}><Icon name="palette" size={13} />{t('print_color_color')}</button>
              <button type="button" className={color ? '' : 'on'} onClick={() => setColor(false)}><Icon name="circle" size={13} />{t('print_color_mono')}</button>
            </span></div>
          </section>
          <section className="print-grp">
            <h4><Icon name="file" size={14} />{t('print_grp_page')}</h4>
            <label htmlFor="med-print-title">{t('print_head_title')}</label>
            <span className="print-title-box">
              <Icon name="text" size={14} />
              <input id="med-print-title" type="text" value={headTitle} placeholder={t('print_head_title_none')} spellCheck={false} onChange={(e) => setHeadTitle(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
              {headTitle && <button type="button" title={t('print_head_title_clear')} aria-label={t('print_head_title_clear')} onClick={() => setHeadTitle('')}><Icon name="close" size={12} /></button>}
            </span>
            <label>{t('set_print_paper')}</label>
            <button type="button" className="print-pick" id="med-paper" onClick={(e) => openPick(e, Object.keys(PRINT_PAPERS).map((id) => ({ id: `paper:${id}`, label: t(`set_print_paper_${id}`), icon: 'file', checked: opts.printPaper === id, radio: true })))}>
              <Icon name="file" size={14} /><span className="ellipsis">{t(`set_print_paper_${opts.printPaper}`)}</span><Icon name="chevronDown" size={12} />
            </button>
            <div className="print-row"><label>{t('print_layout')}</label>
            <span className="print-seg" role="group">
              <button type="button" className={landscape ? '' : 'on'} onClick={() => setOrientation(false)}><span className="print-orient portrait" />{t('print_portrait')}</button>
              <button type="button" className={landscape ? 'on' : ''} onClick={() => setOrientation(true)}><span className="print-orient landscape" />{t('print_landscape')}</button>
            </span></div>
            <div className="print-row"><label>{t('set_print_margin')}</label><NumStep value={Number(opts.printMargin) || 12} min={6} max={25} onChange={(n) => onPrintOpts && onPrintOpts({ printMargin: n })} unit="mm" /></div>
            {code && (
              <>
                <div className="print-row"><label>{t('set_print_font_size')}</label><NumStep value={Number(opts.printFontSize) || 9.5} min={7} max={14} step={0.5} digits={1} onChange={(n) => onPrintOpts && onPrintOpts({ printFontSize: n })} unit="pt" /></div>
                <div className="print-row"><label>{t('set_print_line_height')}</label><NumStep value={Number(opts.printLineHeight) || 1.45} min={1.1} max={2} step={0.05} digits={2} onChange={(n) => onPrintOpts && onPrintOpts({ printLineHeight: n })} /></div>
              </>
            )}
          </section>
          {code && onPrintOpts && (
            <section className="print-grp print-pv-opts">
              <h4><Icon name="listTree" size={14} />{t('print_grp_content')}</h4>
              {[['printHeader', 'set_print_header'], ['printLineNumbers', 'set_print_linenos'], ['printPageNumbers', 'set_print_pages'], ['printDate', 'set_print_date'], ['printBorder', 'set_print_border'],
                ['printSyntax', 'set_print_syntax_s'], ['printColor', 'set_print_color_s'], ['printZebra', 'set_print_zebra_s'], ['printGutter', 'set_print_gutter_s'], ['printWrap', 'set_print_wrap_s']].map(([id, label]) => (
                <label key={id} className="check"><input type="checkbox" checked={!!opts[id]} onChange={() => toggle(id)} /><span>{t(label)}</span></label>
              ))}
            </section>
          )}
          {err && <p className="print-pv-err">{err}</p>}
        </aside>
        <div className="print-pv-right">
          <div className="print-pv-bar">
            <Icon name="eye" size={14} />
            <span className="ellipsis muted small print-pv-name" title={title}>{t('print_preview')} — {title}</span>
            <button className="btn small" title={t('print_zoom_out')} disabled={zoom <= ZOOMS[0] && !fit} onClick={() => stepZoom(-1)}><Icon name="zoomOut" size={14} /></button>
            <span className="muted small print-pv-zoom">{t('print_zoom', { n: Math.round(zoom * 100) })}</span>
            <button className="btn small" title={t('print_zoom_in')} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => stepZoom(1)}><Icon name="zoomIn" size={14} /></button>
            <button className={`btn small ${fit ? 'on' : ''}`} title={t('print_fit')} onClick={() => setFit(true)}><Icon name="fullscreen" size={14} />{t('print_fit')}</button>
          </div>
          <div className={`print-pv-stage${paged ? '' : ' framed'}`} ref={stageRef}>
            <div className="print-pv-scale" style={{ width: sheetW * zoom, height: pageH * zoom }}>
              <div className={`print-pv-sheet${paged ? ' paged' : ''}${landscape ? ' landscape' : ''}`} style={{ width: sheetW, height: pageH, transform: `scale(${zoom})` }}>
                <iframe ref={frameRef} title={title || t('print_preview')} sandbox="allow-same-origin" srcDoc={shown} onLoad={onLoad} />
              </div>
            </div>
          </div>
        </div>
      </div>
      {pick && (
        <ContextMenu anchorEl={pick.el} x={0} y={0} items={pick.items} className="menu-drop" onClose={() => setPick(null)}
          onPick={(id) => { setPick(null); onPickItem(id); }} />
      )}
    </Dialog>
  );
}

export default PrintPreviewDialog;
