// The print window of the user's guide (a window of its own: Tauri popup "print", a browser popup on the web).
//   left    the printer (copies, colour, both sides), the page (paper, direction, margins, letter size), what is
//           printed (chapters, contents, pictures, header, page numbers, which pages)
//   right   the preview: the very sheets that are printed (lib/print-pages.js)
// 인쇄 sends them straight to the chosen printer on Windows; elsewhere the system's own print dialog follows,
// which chooses the printer. The choices are kept in localStorage.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Dialog } from '../dialogs/Dialogs';
import { listPrinters, printSheets, savePdf } from '../lib/backend';
import { helpChapters, helpHtml } from '../help';
import { PAPERS, PRINT_DEFAULTS, layoutPages, pageRange, paperSize, sheetCss } from '../lib/print-pages';
import { Icon, Flag } from './Icons';
import { SizeGrip } from './StatusBar';

const KEY = 'mla.print';
const stored = () => { try { const o = JSON.parse(localStorage.getItem(KEY)) || {}; return { ...PRINT_DEFAULTS, ...o, margins: { ...PRINT_DEFAULTS.margins, ...(o.margins || {}) } }; } catch { return { ...PRINT_DEFAULTS }; } };
const ZOOMS = [25, 33, 50, 67, 75, 100, 125, 150, 200];

function Step({ value, min, max, step = 1, unit, label, onChange }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, Math.round(v / step) * step)));
  return (
    <span className="pr-step" aria-label={label}>
      <button type="button" disabled={value <= min} aria-label={`${label} −`} onClick={() => set(value - step)}><Icon name="minus" size={12} /></button>
      <span className="pr-step-value">{value}{unit && <small> {unit}</small>}</span>
      <button type="button" disabled={value >= max} aria-label={`${label} +`} onClick={() => set(value + step)}><Icon name="plus" size={12} /></button>
    </span>
  );
}
function Pick({ value, items, onChange }) {
  return <span className="pr-seg" role="group">{items.map(([id, icon, label]) => <button key={String(id)} type="button" className={value === id ? 'on' : ''} aria-pressed={value === id} onClick={() => onChange(id)}>{icon}<span>{label}</span></button>)}</span>;
}
const Check = ({ checked, label, onChange }) => <label className="check"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;

export function PrintWindow({ tab = '', info, onClose }) {
  const ui = useLanguage();
  const [want, chapterId] = tab.split(':')[0].split('.');
  const [lang, setLang] = useState(want || ui);
  const [opts, setOpts] = useState(stored);
  const set = (patch) => setOpts((o) => { const n = { ...o, ...patch }; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* private mode */ } return n; });
  const CHAPTERS = helpChapters(lang);
  const [off, setOff] = useState({});   // chapters left out, by number
  const [headerText, setHeaderText] = useState(null);   // null: the title of the guide
  const [range, setRange] = useState('');
  const [laid, setLaid] = useState(null);
  const [printers, setPrinters] = useState(null);
  const [printer, setPrinter] = useState('');
  const [copies, setCopies] = useState(1);
  const [zoom, setZoom] = useState(0);   // 0: a whole sheet in view
  const [fit, setFit] = useState(60);
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ busy: false, text: '', error: false });
  const measure = useRef(null), view = useRef(null), stage = useRef(null);
  const direct = !!(info && info.host === 'tauri' && info.platform === 'win32');
  const title = `MyLauncher — ${t('help_title')}`;
  const header = headerText === null ? title : headerText;

  useEffect(() => { if (want) setLang(want); }, [tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!direct) return;
    listPrinters().then((r) => { setPrinters(r.printers); setPrinter((p) => p || r.defaultPrinter || r.printers[0] || ''); }).catch(() => setPrinters([]));
  }, [direct]);

  const full = useMemo(() => ({ ...opts, headerText: header.trim() }), [opts, header]);
  const run = useRef(0);
  useEffect(() => {
    const mine = ++run.current;
    const id = setTimeout(async () => {
      const chapters = CHAPTERS.filter((c) => !off[c.id]).map((c) => ({ title: c.title, html: helpHtml(c) }));
      const r = chapters.length ? await layoutPages({ host: measure.current, title, tocTitle: t('pr_toc'), chapters, opts: full, stale: () => mine !== run.current }) : { pages: [] };
      if (r && mine === run.current) setLaid({ ...r, opts: full });
    }, 120);
    return () => clearTimeout(id);
  }, [full, off, lang, title]);   // eslint-disable-line react-hooks/exhaustive-deps

  const total = laid ? laid.pages.length : 0;
  const chosen = useMemo(() => pageRange(range, total), [range, total]);

  useLayoutEffect(() => {
    if (!laid || !view.current) return;
    const root = view.current.shadowRoot || view.current.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${sheetCss(laid.opts)}</style><div class="sheets">${laid.pages.join('')}</div>`;
  }, [laid]);
  const scale = zoom || fit;
  useLayoutEffect(() => {
    const root = view.current && view.current.shadowRoot;
    if (!root) return;
    const box = root.querySelector('.sheets');
    if (box) box.style.zoom = scale / 100;
    root.querySelectorAll('.sheet').forEach((s) => s.classList.toggle('off', !!chosen && !chosen.includes(Number(s.dataset.page))));
  }, [laid, scale, chosen]);

  // A whole sheet in the preview until a zoom is chosen.
  useEffect(() => {
    const el = stage.current;
    const { width, height } = paperSize(opts);
    const apply = () => setFit(Math.max(15, Math.floor(100 * Math.min((el.clientWidth - 4) / (width * 96 / 25.4 + 36), (el.clientHeight - 4) / (height * 96 / 25.4 + 36)))));
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [opts.paper, opts.landscape]);

  const sheets = () => (view.current && view.current.shadowRoot ? [...view.current.shadowRoot.querySelectorAll('.sheet')] : []);
  const go = (n) => { const s = sheets()[Math.max(1, Math.min(total, n)) - 1]; if (s) stage.current.scrollTop += s.getBoundingClientRect().top - stage.current.getBoundingClientRect().top - 8; };
  const onScroll = () => {
    const mid = stage.current.getBoundingClientRect().top + stage.current.clientHeight / 2;
    setPage(Math.max(1, sheets().filter((s) => s.getBoundingClientRect().top <= mid).length));
  };
  const stepZoom = (d) => setZoom(d > 0 ? ZOOMS.find((z) => z > scale) || ZOOMS[ZOOMS.length - 1] : [...ZOOMS].reverse().find((z) => z < scale) || ZOOMS[0]);
  const wheel = useRef(stepZoom); wheel.current = stepZoom;
  useEffect(() => {
    const el = stage.current;
    const on = (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); wheel.current(e.deltaY < 0 ? 1 : -1); } };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  const ready = !!laid && total > 0 && !!chosen && !state.busy;
  // The chosen sheets as the only thing of this page that is printed, for the time of `work`.
  const withSheets = async (work) => {
    const { width, height } = paperSize(laid.opts);
    const host = document.createElement('div');
    host.id = 'print-root';
    host.attachShadow({ mode: 'open' }).innerHTML = `<style>${sheetCss(laid.opts)}</style><div class="sheets">${chosen.map((n) => laid.pages[n - 1]).join('')}</div>`;
    const style = document.createElement('style');
    style.textContent = `@page { size: ${width}mm ${height}mm; margin: 0; }`;
    document.head.append(style);
    document.body.append(host);
    try {
      await Promise.all([...host.shadowRoot.querySelectorAll('img')].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = r; im.onerror = r; }))));
      const [w, h] = PAPERS[laid.opts.paper] || PAPERS.A4;
      return await work({ printer, copies, color: laid.opts.color, duplex: laid.opts.duplex, landscape: laid.opts.landscape, widthMm: w, heightMm: h });
    } finally { host.remove(); style.remove(); }
  };
  const start = async (work, done) => {
    if (!ready) return;
    setState({ busy: true, text: t('pr_working'), error: false });
    try {
      const r = await withSheets(work);
      setState({ busy: false, text: r === false ? '' : done, error: false });
    } catch (err) {
      const code = err && err.message ? err.message : String(err);
      setState({ busy: false, text: ['unavailable', 'failed', 'timeout'].includes(code) ? t(`pr_err_${code}`) : code, error: true });
    }
  };
  const print = () => { if (!direct || printer) start(printSheets, direct ? t('pr_sent', { name: printer, n: chosen ? chosen.length : 0 }) : ''); };
  const pdf = () => start((job) => savePdf(job, `${title}.pdf`, t('pr_pdf')), t('pr_saved'));

  const keys = useRef(null); keys.current = { print, onClose };
  useEffect(() => {
    const on = (e) => {
      if (e.key === 'Escape') keys.current.onClose();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); keys.current.print(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const only = () => setOff(Object.fromEntries(CHAPTERS.filter((c) => c.id !== chapterId).map((c) => [c.id, true])));
  const defaults = () => { set(structuredClone(PRINT_DEFAULTS)); setOff({}); setRange(''); setCopies(1); setHeaderText(null); };
  const margin = (k) => <div className="pr-row" key={k}><span>{t(`pr_m_${k}`)}</span><Step label={t(`pr_m_${k}`)} value={opts.margins[k]} min={8} max={40} unit="mm" onChange={(v) => set({ margins: { ...opts.margins, [k]: v } })} /></div>;

  return (
    <Dialog embedded className="print-window" icon="print" title={t('help_print')} onClose={onClose}
      footer={<>
        <button className="btn" data-act="print-defaults" onClick={defaults}><Icon name="reset" size={14} />{t('set_defaults')}</button>
        <span className={`pr-state ${state.error ? 'danger' : 'muted'}`}>{state.busy && <span className="inst-spinner" />}{state.text}</span>
        {direct && <button className="btn" data-act="print-pdf" disabled={!ready} onClick={pdf}><Icon name="save" size={14} />{t('pr_pdf')}</button>}
        <button className="btn primary" data-act="print" disabled={!ready || (direct && !printer)} onClick={print}><Icon name="print" size={14} />{t('pr_print')}</button>
        <button className="btn" data-act="print-cancel" onClick={onClose}><Icon name="close" size={14} />{t('cancel')}</button>
      </>}>
      <div className="pr-layout">
        <aside className="pr-side">
          <fieldset className="settings-group">
            <legend>{t('pr_printer')}</legend>
            {direct ? <>
              <select data-field="printer" aria-label={t('pr_printer')} value={printer} onChange={(e) => setPrinter(e.target.value)}>
                {!printers && <option value="">{t('pr_reading')}</option>}
                {printers && !printers.length && <option value="">{t('pr_none')}</option>}
                {(printers || []).map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <div className="pr-row"><span>{t('pr_copies')}</span><Step label={t('pr_copies')} value={copies} min={1} max={99} onChange={setCopies} /></div>
            </> : <p className="muted small pr-hint">{t('pr_system')}</p>}
            <div className="pr-row"><span>{t('pr_color')}</span><Pick value={opts.color} onChange={(v) => set({ color: v })} items={[[true, <Icon name="palette" size={13} />, t('pr_color_on')], [false, <Icon name="circle" size={13} />, t('pr_color_off')]]} /></div>
            {direct && <div className="pr-row"><span>{t('pr_duplex')}</span>
              <select data-field="duplex" aria-label={t('pr_duplex')} value={opts.duplex} onChange={(e) => set({ duplex: e.target.value })}>{['off', 'long', 'short'].map((d) => <option key={d} value={d}>{t(`pr_duplex_${d}`)}</option>)}</select></div>}
          </fieldset>
          <fieldset className="settings-group">
            <legend>{t('pr_page')}</legend>
            <div className="pr-row"><span>{t('pr_paper')}</span>
              <select data-field="paper" aria-label={t('pr_paper')} value={opts.paper} onChange={(e) => set({ paper: e.target.value })}>{Object.entries(PAPERS).map(([id, [w, h]]) => <option key={id} value={id}>{id} ({w} × {h} mm)</option>)}</select></div>
            <div className="pr-row"><span>{t('pr_direction')}</span><Pick value={opts.landscape} onChange={(v) => set({ landscape: v })} items={[[false, <Icon name="file" size={14} />, t('pr_portrait')], [true, <Icon name="file" size={14} className="pr-wide" />, t('pr_landscape')]]} /></div>
            <div className="pr-row"><span>{t('pr_font')}</span><Step label={t('pr_font')} value={opts.fontSize} min={7} max={16} step={0.5} unit="pt" onChange={(v) => set({ fontSize: v })} /></div>
            <div className="pr-sub">{t('pr_margins')}</div>
            <div className="pr-two">{['top', 'bottom', 'left', 'right'].map(margin)}</div>
          </fieldset>
          <fieldset className="settings-group">
            <legend>{t('pr_content')}</legend>
            <div className="pr-row"><span>{t('set_language')}</span><Pick value={lang} onChange={setLang} items={[['ko', <Flag country="kr" width={16} />, '한국어'], ['en', <Flag country="gb" width={16} />, 'English']]} /></div>
            <div className="pr-row"><span>{t('pr_range')}</span><input type="text" data-field="range" className={chosen ? '' : 'bad'} aria-label={t('pr_range')} value={range} placeholder={t('pr_range_ph')} onChange={(e) => setRange(e.target.value)} /></div>
            <Check checked={opts.header} label={t('pr_header')} onChange={(v) => set({ header: v })} />
            {opts.header && <input type="text" data-field="header" aria-label={t('pr_header')} value={header} onChange={(e) => setHeaderText(e.target.value)} />}
            <Check checked={opts.pageNumbers} label={t('pr_numbers')} onChange={(v) => set({ pageNumbers: v })} />
            <Check checked={opts.toc} label={t('pr_with_toc')} onChange={(v) => set({ toc: v })} />
            <Check checked={opts.pictures} label={t('pr_pictures')} onChange={(v) => set({ pictures: v })} />
            <Check checked={opts.chapterBreak} label={t('pr_break')} onChange={(v) => set({ chapterBreak: v })} />
            <div className="pr-sub"><span>{t('pr_chapters')}</span><span className="spacer" />
              <button type="button" className="btn small-btn" data-act="chapters-all" onClick={() => setOff({})}><Icon name="checkSquare" size={12} />{t('pr_all')}</button>
              {chapterId && <button type="button" className="btn small-btn" data-act="chapters-this" onClick={only}><Icon name="bookOpen" size={12} />{t('pr_this')}</button>}</div>
            <div className="pr-chapters">{CHAPTERS.map((c) => <Check key={c.id} checked={!off[c.id]} label={c.title} onChange={(v) => setOff((o) => ({ ...o, [c.id]: !v }))} />)}</div>
          </fieldset>
        </aside>
        <div className="pr-main">
          <div className="pr-bar">
            <Icon name="eye" size={14} /><b>{t('pr_preview')}</b>
            <span className="spacer" />
            <button type="button" className="icon-btn" title={t('pr_prev')} disabled={page <= 1} onClick={() => go(page - 1)}><Icon name="chevronUp" size={14} /></button>
            <span className="pr-no pr-pages">{total ? Math.min(page, total) : 0} / {total}</span>
            <button type="button" className="icon-btn" title={t('pr_next')} disabled={page >= total} onClick={() => go(page + 1)}><Icon name="chevronDown" size={14} /></button>
            <span className="pr-sep" />
            <button type="button" className="icon-btn" title={t('pr_zoom_out')} disabled={scale <= ZOOMS[0]} onClick={() => stepZoom(-1)}><Icon name="zoomOut" size={14} /></button>
            <span className="pr-no">{scale}%</span>
            <button type="button" className="icon-btn" title={t('pr_zoom_in')} disabled={scale >= ZOOMS[ZOOMS.length - 1]} onClick={() => stepZoom(1)}><Icon name="zoomIn" size={14} /></button>
            <button type="button" className="btn small-btn" disabled={!zoom} onClick={() => setZoom(0)}><Icon name="fullscreen" size={13} />{t('pr_fit')}</button>
          </div>
          <div className="pr-stage" ref={stage} onScroll={onScroll} data-cut={laid ? laid.cut || 0 : undefined}>
            <div ref={view} className="pr-view" />
            {!laid && <div className="pr-wait"><span className="inst-spinner" /></div>}
            {laid && !total && <div className="pr-wait muted">{t('pr_empty')}</div>}
          </div>
        </div>
      </div>
      <div ref={measure} className="pr-measure" aria-hidden="true" />
      <SizeGrip />
    </Dialog>
  );
}

export default PrintWindow;
