import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { ALL_THEME_IDS, applyCustomTheme, loadCustomTheme } from '../lib/themes';
import { closeThisWindow, invoke, isDesktop, pickSave } from '../lib/host';
import { cleanSetup, defaultSetup, geometryOf, MARGIN, MARGIN_PRESETS, packBlocks, PAPERS, pagesToPrint, printJob, SCALE } from '../lib/printLayout';
import { GUIDES, pictureUrls, renderGuide } from './GuidePage';
import { IconArrowLeft, IconArrowRight, IconPdf, IconPrinter, IconX } from './Icons';
import Stepper from './Stepper';

const SETUP_KEY = 'zm-print-setup';
export const PRINT_REQUEST_KEY = 'zm-print-request';
const FONT = { min: 6, max: 20, step: 0.5 };

const loadSetup = () => {
  try { return cleanSetup(JSON.parse(localStorage.getItem(SETUP_KEY) || '{}')); } catch { return defaultSetup(); }
};
const loadRequest = () => {
  try { return JSON.parse(localStorage.getItem(PRINT_REQUEST_KEY) || 'null') ?? { kind: 'guide' }; } catch { return { kind: 'guide' }; }
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A choice of a few, as buttons on one line. */
function Seg({ id, value, options, onChange }) {
  return (
    <div className="segmented print-seg" data-testid={id}>
      {options.map(([v, label]) => (
        <button key={v} type="button" data-value={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

// The print window: what to print comes from the window that asked (the user's guide); the printer,
// paper and page settings are chosen here, with every page shown as it will print. Print sends the
// pages straight to the chosen printer, without the system's print dialog.
export default function PrintPage() {
  const { t } = useTranslation();
  const [request, setRequest] = useState(loadRequest);
  const [setup, setSetupState] = useState(loadSetup);
  const [printers, setPrinters] = useState(null);
  const [pages, setPages] = useState([]);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(null);
  const [status, setStatus] = useState('');
  const [theme, setTheme] = useState(() => {
    const s = localStorage.getItem('zm-theme');
    return ALL_THEME_IDS.includes(s) ? s : 'dark';
  });
  const measure = useRef(null);
  const area = useRef(null);
  const stage = useRef(null);
  const sheet = useRef(null);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const lang = request.lang || localStorage.getItem('zm-lang');
    if (lang && i18n.language !== lang) i18n.changeLanguage(lang);
  }, [request.lang]);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === 'zm-theme' && ALL_THEME_IDS.includes(e.newValue)) setTheme(e.newValue);
      else if (e.key === 'zm-custom-theme') applyCustomTheme(loadCustomTheme());
      else if (e.key === PRINT_REQUEST_KEY) {
        setRequest(loadRequest());
        setPage(0);
        window.focus();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!isDesktop) return;
    invoke('list_printers').then((list) => {
      setPrinters(list);
      // The first time: the computer's default printer.
      setSetupState((s) => (s.printer || !list?.defaultPrinter ? s : { ...s, printer: list.defaultPrinter }));
    }).catch(() => setPrinters({ printers: [], defaultPrinter: '', filePrinters: [] }));
  }, []);

  const setSetup = (patch) => {
    setSetupState((s) => {
      const next = cleanSetup({ ...s, ...patch });
      try { localStorage.setItem(SETUP_KEY, JSON.stringify(next)); } catch { /* storage off */ }
      return next;
    });
  };
  const fontPt = Math.min(FONT.max, Math.max(FONT.min, Number(setup.fontPt) || Math.round((Number(request.size) || 14) * 0.72 * 2) / 2));

  // ── The document and its pages ─────────────────────────────────────────────────────────────
  const lang = request.lang === 'en' ? 'en' : 'ko';
  const doc = useMemo(() => renderGuide(GUIDES[lang], pictureUrls()), [lang]);
  const title = t('print.guideTitle');
  const g = geometryOf(setup);

  const paginate = useCallback(() => {
    const box = measure.current;
    if (!box) return;
    const probe = box.querySelector('.print-probe');
    const pxPerMm = probe ? probe.getBoundingClientRect().height / 100 : 3.7795;
    const room = g.inner.height * pxPerMm;
    const kids = [...box.querySelector('.print-flow').children];
    const tops = kids.map((k) => k.getBoundingClientRect().top);
    const end = box.querySelector('.print-flow').getBoundingClientRect().bottom;
    const blocks = kids.map((k, i) => {
      const h = (i + 1 < kids.length ? tops[i + 1] : end) - tops[i];
      const b = { h, keepWithNext: /^H[1-6]$/.test(k.tagName) };
      if (k.tagName === 'TABLE') {
        const head = k.tHead?.getBoundingClientRect().height ?? 0;
        b.head = head;
        b.rows = [...(k.tBodies[0]?.rows ?? [])].map((r) => r.getBoundingClientRect().height);
      }
      return b;
    });
    const packed = packBlocks(blocks, room);
    setPages(packed.map((pieces) => pieces.map(({ block, rows }) => {
      const el = kids[block];
      if (!rows) return el.outerHTML;
      const copy = el.cloneNode(true);
      const body = copy.tBodies[0];
      [...body.rows].forEach((r, i) => { if (i < rows[0] || i >= rows[1]) r.remove(); });
      return copy.outerHTML;
    }).join('')));
  }, [g.inner.height]);

  // Lay out again whenever what is printed or how changes, and once the pictures are in.
  useLayoutEffect(() => {
    paginate();
    const box = measure.current;
    const images = [...(box?.querySelectorAll('img') ?? [])].filter((img) => !img.complete);
    let left = images.length;
    const done = () => { left -= 1; if (left <= 0) paginate(); };
    images.forEach((img) => { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); });
    document.fonts?.ready?.then(() => paginate()).catch(() => {});
  }, [doc, paginate, fontPt, setup.paper, setup.orientation, setup.scale, setup.marginPreset, setup.margins.top, setup.margins.right, setup.margins.bottom, setup.margins.left, setup.headerFooter, setup.pageNumbers]);

  const printed = pagesToPrint(setup, pages.length);
  useEffect(() => { setPage((p) => Math.min(p, Math.max(0, pages.length - 1))); }, [pages.length]);

  const date = new Date().toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR');
  const pageHtml = (i) => {
    const m = g.margins;
    const head = setup.headerFooter ? `<header class="pp-head"><b>${esc(title)}</b><span class="grow"></span><span>${esc(date)}</span></header>` : '';
    const number = setup.pageNumbers ? `<span>${esc(t('print.pageOf', { n: i + 1, total: pages.length }))}</span>` : '';
    const foot = setup.headerFooter ? `<footer class="pp-foot"><span>MyZipMaster</span><span class="grow"></span>${number}</footer>` : number ? `<footer class="pp-foot bare"><span class="grow"></span>${number}</footer>` : '';
    return `<div class="pp-page${setup.color === 'grey' ? ' grey' : ''}${setup.backgrounds ? '' : ' plain'}" data-page="${i + 1}" style="width:${g.width}mm;height:${g.height}mm;padding:${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm">${head}<main class="pp-body"><div class="pp-zoom guide-print" style="zoom:${g.scale};font-size:${fontPt}pt;width:${g.inner.width}mm;--pp-img-max:${(g.inner.height * 0.55).toFixed(1)}mm">${pages[i] ?? ''}</div></main>${foot}</div>`;
  };

  // The preview: the page fits the area, centred.
  const fit = useCallback(() => {
    const a = area.current;
    const s = stage.current;
    const p = s?.firstElementChild;
    if (!a || !s || !p) return;
    const box = a.getBoundingClientRect();
    const scale = Math.min((box.width - 32) / p.offsetWidth, (box.height - 32) / p.offsetHeight);
    Object.assign(s.style, { transform: `scale(${scale})`, width: `${p.offsetWidth}px`, height: `${p.offsetHeight}px`, left: `${(box.width - p.offsetWidth * scale) / 2}px`, top: `${(box.height - p.offsetHeight * scale) / 2}px` });
  }, []);
  useLayoutEffect(fit);
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fit]);

  // ── Printing ──────────────────────────────────────────────────────────────────────────────
  const fillSheets = () => {
    if (sheet.current) sheet.current.innerHTML = printed.map((n) => pageHtml(n - 1)).join('');
    let style = document.getElementById('print-page-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'print-page-style';
      document.head.append(style);
    }
    // A hair under the paper's height: a page exactly as tall as the sheet can round over it and print an empty one.
    style.textContent = `@page { size: ${g.width}mm ${g.height}mm; margin: 0; }\n@media print { .print-sheet .pp-page { height: ${g.height - 0.5}mm !important; } }`;
  };
  const errorText = (e) => {
    const code = String(e?.message ?? e);
    return ['printer-unavailable', 'print-failed', 'print-timeout'].includes(code) ? t(`print.err.${code}`) : code;
  };
  const filePrinter = () => {
    const name = printJob(setup, printers?.printers).printer || printers?.defaultPrinter || '';
    return (printers?.filePrinters ?? []).includes(name) ? name : '';
  };
  const savePdf = async () => {
    if (!isDesktop) {
      fillSheets();
      window.print();
      return;
    }
    const path = await pickSave({ title: t('print.savePdf'), defaultPath: `${title}.pdf` });
    if (!path) return;
    const file = /\.pdf$/i.test(path) ? path : `${path}.pdf`;
    setBusy(t('print.preparing'));
    try {
      fillSheets();
      await invoke('print_pages_to_pdf', { job: printJob(setup, printers?.printers), path: file });
      setStatus(t('print.saved', { name: file.split(/[\\/]/).pop() }));
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const doPrint = async () => {
    if (!printed.length) return;
    // Microsoft Print to PDF and the like ask for a file name: save the PDF here instead.
    if (isDesktop && !window.__zmPrintHook && /pdf/i.test(filePrinter())) {
      await savePdf();
      return;
    }
    setBusy(t('print.printing'));
    try {
      fillSheets();
      const job = printJob(setup, printers?.printers);
      if (window.__zmPrintHook) await window.__zmPrintHook(job, printed.length);
      else if (isDesktop && printers?.printers?.length && !filePrinter()) await invoke('print_direct', { job });
      else window.print();
      setStatus(t('print.sent', { count: printed.length }));
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  // ── The window ────────────────────────────────────────────────────────────────────────────
  const marginStep = (side, label) => (
    <label className="print-margin">
      <span>{label}</span>
      <Stepper id={`print-margin-${side}`} value={setup.margins[side]} unit="mm" step={MARGIN.step} min={MARGIN.min} max={MARGIN.max} disabled={setup.marginPreset !== 'custom'} onChange={(v) => setSetup({ marginPreset: 'custom', margins: { ...setup.margins, [side]: v } })} />
    </label>
  );
  const list = printers?.printers ?? [];
  const total = pages.length;
  const inRange = printed.includes(page + 1);

  return (
    <div className="settings-page print-page" data-testid="print-page">
      <div className="settings-page-head">
        <div className="modal-title">
          <span className="mh-icon"><IconPrinter size={18} /></span>
          <h2>{t('print.title')} — {title}</h2>
        </div>
        <button className="iconbtn" data-testid="print-close" onClick={closeThisWindow} title={t('about.close')}><IconX /></button>
      </div>
      <div className="print-layout">
        <div className="print-options" data-testid="print-options">
          <div className="print-group">{t('print.secPrinter')}</div>
          <div className="print-row">
            <label>{t('print.printer')}</label>
            {isDesktop && list.length ? (
              <select className="select" data-testid="print-printer" value={setup.printer || printers?.defaultPrinter || ''} onChange={(e) => setSetup({ printer: e.target.value })}>
                {list.map((p) => <option key={p} value={p}>{p}{p === printers?.defaultPrinter ? ` (${t('print.default')})` : ''}</option>)}
              </select>
            ) : (
              <span className="hint" data-testid="print-printer-none">{isDesktop && printers ? t('print.noPrinter') : t('print.browserDialog')}</span>
            )}
          </div>
          <div className="print-row">
            <label>{t('print.copies')}</label>
            <Stepper id="print-copies" value={setup.copies} min={1} max={999} onChange={(v) => setSetup({ copies: v })} />
          </div>
          <div className="print-group">{t('print.secPage')}</div>
          <div className="print-row">
            <label>{t('print.paper')}</label>
            <select className="select" data-testid="print-paper" value={setup.paper} onChange={(e) => setSetup({ paper: e.target.value })}>
              {Object.entries(PAPERS).map(([id, p]) => <option key={id} value={id}>{id} ({p.width} × {p.height} mm)</option>)}
            </select>
          </div>
          <div className="print-row">
            <label>{t('print.orientation')}</label>
            <Seg id="print-orientation" value={setup.orientation} options={[['portrait', t('print.portrait')], ['landscape', t('print.landscape')]]} onChange={(v) => setSetup({ orientation: v })} />
          </div>
          <div className="print-row">
            <label>{t('print.margins')}</label>
            <Seg id="print-margin" value={setup.marginPreset} options={[...Object.keys(MARGIN_PRESETS).map((k) => [k, t(`print.margin_${k}`)]), ['custom', t('print.margin_custom')]]} onChange={(v) => setSetup(v === 'custom' ? { marginPreset: v, margins: setup.margins } : { marginPreset: v })} />
          </div>
          <div className="print-margins">
            {marginStep('top', t('print.top'))}
            {marginStep('bottom', t('print.bottom'))}
            {marginStep('left', t('print.left'))}
            {marginStep('right', t('print.right'))}
          </div>
          <div className="print-row">
            <label>{t('print.scale')}</label>
            <Stepper id="print-scale" value={setup.scale} unit="%" step={SCALE.step} min={SCALE.min} max={SCALE.max} onChange={(v) => setSetup({ scale: v })} />
          </div>
          <div className="print-row">
            <label>{t('print.font')}</label>
            <Stepper id="print-font" value={fontPt} unit="pt" step={FONT.step} min={FONT.min} max={FONT.max} onChange={(v) => setSetup({ fontPt: v })} />
          </div>
          <div className="print-group">{t('print.secPrint')}</div>
          <div className="print-row">
            <label>{t('print.range')}</label>
            <Seg id="print-range" value={setup.range} options={[['all', t('print.rangeAll')], ['custom', t('print.rangeCustom')]]} onChange={(v) => setSetup({ range: v, ...(v === 'custom' && setup.range !== 'custom' ? { from: 1, to: Math.max(1, total) } : {}) })} />
          </div>
          <div className={`print-row${setup.range === 'custom' ? '' : ' off'}`}>
            <label>{t('print.pagesFromTo')}</label>
            <span className="print-fromto">
              <Stepper id="print-from" value={setup.from} min={1} max={Math.max(1, total)} disabled={setup.range !== 'custom'} onChange={(v) => setSetup({ from: v })} />
              <span>–</span>
              <Stepper id="print-to" value={setup.to} min={1} max={Math.max(1, total)} disabled={setup.range !== 'custom'} onChange={(v) => setSetup({ to: v })} />
            </span>
          </div>
          <div className="print-row">
            <label>{t('print.color')}</label>
            <Seg id="print-color" value={setup.color} options={[['color', t('print.colorColor')], ['grey', t('print.colorGrey')]]} onChange={(v) => setSetup({ color: v })} />
          </div>
          <div className="print-checks">
            <label className="check"><input type="checkbox" data-testid="print-header" checked={setup.headerFooter} onChange={(e) => setSetup({ headerFooter: e.target.checked })} />{t('print.headerFooter')}</label>
            <label className="check"><input type="checkbox" data-testid="print-numbers" checked={setup.pageNumbers} onChange={(e) => setSetup({ pageNumbers: e.target.checked })} />{t('print.pageNumbers')}</label>
            <label className="check"><input type="checkbox" data-testid="print-backgrounds" checked={setup.backgrounds} onChange={(e) => setSetup({ backgrounds: e.target.checked })} />{t('print.backgrounds')}</label>
          </div>
        </div>
        <div className="print-preview-side">
          <div className="print-preview" ref={area} data-testid="print-preview">
            {total ? (
              <div className={`print-stage${inRange ? '' : ' skipped'}`} ref={stage} dangerouslySetInnerHTML={{ __html: pageHtml(page) }} />
            ) : <div className="print-empty">{t('print.laying')}</div>}
          </div>
          <div className="print-nav">
            <button className="iconbtn" data-testid="print-prev" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))} title={t('print.prev')}><IconArrowLeft size={18} /></button>
            <span data-testid="print-page-number">{t('print.pageOf', { n: total ? page + 1 : 0, total })}</span>
            <button className="iconbtn" data-testid="print-next" disabled={page >= total - 1} onClick={() => setPage((p) => Math.min(total - 1, p + 1))} title={t('print.next')}><IconArrowRight size={18} /></button>
            <span className="print-summary" data-testid="print-summary">
              {setup.paper} · {t(`print.${setup.orientation}`)} · {g.width} × {g.height} mm · {t('print.willPrint', { count: printed.length })}{inRange ? '' : ` · ${t('print.notPrinted')}`}
            </span>
          </div>
        </div>
      </div>
      <div className="settings-page-foot print-foot">
        <span className="print-status" data-testid="print-status">{busy ?? status}</span>
        <button className="btn" data-testid="print-pdf" disabled={!!busy || !total} onClick={savePdf}><IconPdf size={16} />{t('print.savePdf')}</button>
        <button className="btn" data-testid="print-cancel" onClick={closeThisWindow}>{t('common.cancel')}</button>
        <button className="btn primary" data-testid="print-go" disabled={!!busy || !printed.length} onClick={doPrint}><IconPrinter size={16} />{t('print.print')}</button>
      </div>
      {/* Measured, never seen: the document as wide as a page's text, to find where pages break. */}
      <div className="print-measure" ref={measure} aria-hidden="true">
        <div className="print-probe" />
        <div className="print-flow guide-print" style={{ width: `${g.inner.width}mm`, fontSize: `${fontPt}pt`, '--pp-img-max': `${(g.inner.height * 0.55).toFixed(1)}mm` }} dangerouslySetInnerHTML={{ __html: doc.html }} />
      </div>
      {/* What the printer gets: only the pages. */}
      <div className="print-sheet" ref={sheet} />
    </div>
  );
}
