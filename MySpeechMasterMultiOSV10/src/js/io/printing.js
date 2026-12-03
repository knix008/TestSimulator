// The print window (package print): an independent OS window on the desktop, laid out like the
// print windows of the other My… apps (MyConcept / MyAudioMaker): settings on the left in two
// columns of collapsible groups (Printer, Pages, Header & Footer | Layout, Page Setup) on an aligned
// icon · label · control grid, a live preview of the sheets on the right, and page navigation,
// zoom, Save as PDF, Print and Close in the bottom bar.
//
// What is printed is drawn by printPages.js from the settings (printSetup.js) — the preview, the
// print view (@page size = the sheet) and the web PDF are the same sheets. Desktop: Print goes
// straight to the chosen printer (the Windows webview Print with copies, collation, two-sided, colour —
// printing.rs), Save as PDF is the Windows webview PrintToPdf. Web: the browser's print dialog and a PDF made
// of sheet pictures (printPdf.js). The last used settings are kept with the document (doc.print);
// "Save as Default" keeps them for every document (settings 'printDefaults').
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { settings } from '../core/settings.js';
import { openDialog, toast, alertBox } from '../editor/dialogs.js';
import { h } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from './platform.js';
import {
  PAPERS, PAPER_IDS, HANDOUTS, NUP, PAGE_NUM_POS, DATE_FORMATS, PX_PER_MM, DEFAULT_SETUP,
  normalizeSetup, resolveSetup, appDefaultOf, docSetupOf, sameSetup, parseRange, pickSlides, showUnit, fromUnit, formatDate,
} from './printSetup.js';
import { buildSheets } from './printPages.js';
import { pdfFromJpegPages, sheetToJpeg, mediaDataUrl } from './printPdf.js';

const GROUPS_KEY = 'msm.printGroups';
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];

const CSS = `
.dialog-box.print-dialog-box{width:1380px;min-width:1380px;max-width:1380px}
.pr-layout{display:grid;grid-template-columns:760px minmax(0,1fr);height:720px;min-height:0}
.pr-side{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--border);background:var(--bg-secondary)}
.pr-options{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:0 14px;padding:6px 14px;overflow:auto}
.pr-col{min-width:0;display:flex;flex-direction:column}
.pr-group{margin-bottom:6px}
.pr-group>h3{display:flex;align-items:center;gap:6px;margin:6px 0 2px;padding:4px 0;font-size:12.5px;font-weight:600;color:var(--text-primary);border-bottom:1px solid var(--border);cursor:pointer;user-select:none}
.pr-group>h3 svg{width:16px;height:16px;flex:none}
.pr-group>h3 .pr-fold{margin-left:auto;display:inline-flex;transition:transform .15s}
.pr-group.collapsed>h3 .pr-fold{transform:rotate(-90deg)}
.pr-group.collapsed>.pr-rows{display:none}
.pr-row{display:grid;grid-template-columns:18px 104px minmax(0,1fr);align-items:center;gap:6px;min-height:30px;padding:2px 0;border-bottom:1px solid color-mix(in srgb,var(--border) 45%,transparent)}
.pr-row>.pr-ico{display:inline-flex}.pr-row>.pr-ico svg{width:16px;height:16px}
.pr-row>.pr-lbl{font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-row>.pr-ctl{display:flex;align-items:center;gap:6px;min-width:0}
.pr-row>.pr-ctl>select,.pr-row>.pr-ctl>input[type=text]{flex:1 1 auto;min-width:0;height:26px}
.pr-row.pr-toggle>.pr-ctl{justify-content:flex-end}
.pr-row.pr-radio{grid-template-columns:18px minmax(0,1fr);cursor:pointer}
.pr-row.pr-radio>.pr-lbl{display:flex;align-items:center;gap:6px;color:var(--text-primary)}
.pr-row.pr-radio>.pr-lbl svg{width:16px;height:16px;flex:none}
.pr-row.pr-off{opacity:.42;pointer-events:none}
.pr-row input.pr-bad{border-color:#ef4444!important;outline:1px solid #ef4444}
.pr-ctl .seg{flex:1 1 auto}.pr-ctl .seg button{gap:4px;font-size:12px}.pr-ctl .seg button svg{width:14px;height:14px}
.pr-num{display:flex;align-items:center;border:1px solid var(--input-border);border-radius:4px;background:var(--input-bg);height:26px;overflow:hidden;flex:1 1 auto;min-width:0}
.pr-num input{border:none!important;background:transparent!important;height:24px!important;text-align:center;min-width:0;flex:1;padding:0 2px!important;color:var(--text-primary)}
.pr-num button{width:22px;height:24px;border:none;background:transparent;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center;flex:none}
.pr-num button:hover{background:var(--btn-hover)}.pr-num button svg{width:12px;height:12px}
.pr-num .pr-unit{font-size:11px;color:var(--text-muted);padding-right:4px}
.pr-pair{display:grid;grid-template-columns:1fr 1fr;gap:6px;flex:1 1 auto;min-width:0}
.pr-switch{position:relative;width:34px;height:18px;flex:none}
.pr-switch input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer;z-index:1}
.pr-switch span{position:absolute;inset:0;border-radius:9px;background:var(--bg-tertiary);border:1px solid var(--border);transition:background .15s}
.pr-switch span::after{content:'';position:absolute;left:2px;top:2px;width:12px;height:12px;border-radius:50%;background:var(--text-secondary);transition:transform .15s}
.pr-switch input:checked+span{background:var(--accent);border-color:var(--accent)}
.pr-switch input:checked+span::after{transform:translateX(16px);background:#fff}
.pr-sidebar-foot{display:flex;gap:8px;padding:8px 14px;border-top:1px solid var(--border)}
.pr-sidebar-foot button,.pr-navbar button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid var(--border);border-radius:4px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;font-size:12px}
.pr-sidebar-foot button:hover,.pr-navbar button:hover{border-color:var(--accent)}
.pr-sidebar-foot svg,.pr-navbar svg{width:16px;height:16px}
.pr-navbar{display:flex;align-items:center;gap:4px;min-width:0}
.dialog-footer .pr-navbar button{padding:0 6px;min-width:0;width:auto;height:28px;flex:none;justify-content:center}.pr-navbar button:disabled{opacity:.4;cursor:default}
.print-dialog-box .dialog-footer button{white-space:nowrap}
.pr-navbar .pr-pageno{min-width:110px;text-align:center;font-size:12.5px}
.pr-navbar .pr-zoomv{min-width:46px;text-align:center;font-size:12px;color:var(--text-secondary)}
.pr-navbar .pr-sep{width:1px;height:20px;background:var(--border);margin:0 6px}
.pr-navbar .pr-status{font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-left:6px}
.pr-layout .pr-view{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--viewer-bg)}
.pr-layout .print-preview{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;padding:16px;overflow:auto;scrollbar-gutter:stable both-edges}
.pr-layout .print-preview>.pr-sheetwrap{margin:auto;flex:none;position:relative;box-shadow:0 2px 12px rgba(0,0,0,.45);background:#fff}
.pr-layout .print-preview>.pr-empty{margin:auto;display:flex;gap:8px;align-items:center;color:var(--text-muted)}
.pr-layout .print-preview>.pr-empty svg{width:18px;height:18px}
`;

/** Page setup a printed document (user's guide, tutorial) starts with. */
const DOC_BASE = { orient: 'portrait', hfScope: 'all', header: '{title}', pageNum: true, pageNumPos: 'bc', scaleMode: 'percent', scale: 100 };

/**
 * source: null = the open presentation; or a document source (printDoc.js docSource) — the user's
 * guide / tutorial print through this same window with the page options that fit a document.
 */
export async function openPrint({ pdf = false, source = null, preset = null } = {}) {   // preset: package exportdoc (what / range / paper … of an export)
  const isDoc = source?.kind === 'doc';
  if (!isDoc && !store.doc) return;
  const d = isDoc ? { title: source.title, slides: [], customShows: [], size: { w: 1280, h: 720 }, print: null } : store.doc;
  const S = !isDoc;   // slide-only rows
  const lang = getLang();
  let job = isDoc
    ? resolveSetup({ appDefault: { ...DOC_BASE, ...(settings.get('printDocSetup') || {}) }, docPortrait: true })
    : resolveSetup({ appDefault: settings.get('printDefaults'), docSaved: d.print, docPortrait: d.size.h > d.size.w });
  if (isDoc) job = normalizeSetup({ ...job, what: 'slides', scaleMode: 'percent' });
  if (S && store.slideSelection.length > 1) job.range = 'selection';
  if (preset) job = normalizeSetup({ ...job, ...preset });   // package exportdoc
  let printers = { printers: [], defaultPrinter: '', filePrinters: [], duplexPrinters: [], direct: false };
  if (P.isDesktop) { try { printers = { ...printers, ...(await P.invoke('list_printers')) }; } catch { /* no printers */ } }
  const direct = P.isDesktop && printers.direct;
  if (job.printer && job.printer !== '__system' && !printers.printers.includes(job.printer)) job.printer = '';
  let page = 0;
  let zoom = null;   // null = fit the window; else a scale (1 = actual size)
  let built = null;
  const now = new Date();
  let collapsed = {};
  try { collapsed = JSON.parse(localStorage.getItem(GROUPS_KEY) || '{}') || {}; } catch { /* */ }

  // ── controls (each carries data-k = the setting it changes, for the tests too) ──
  const whens = [];   // [row, () => enabled]
  let refreshers = [];   // functions that copy job → controls (after Reset)
  const set = (patch) => {
    job = normalizeSetup({ ...job, ...patch });
    page = patch.page ?? page;
    for (const f of refreshers) f();
    refreshStates();
    schedule();
  };
  const row = (ic, label, ctl, { tip = '', when = null, cls = '' } = {}) => {
    const r = h('div', { class: `pr-row ${cls}`, title: tip || label }, h('span', { class: 'pr-ico', html: icon(ic) }), h('span', { class: 'pr-lbl', text: label }), h('div', { class: 'pr-ctl' }, ctl));
    if (when) whens.push([r, when]);
    return r;
  };
  const sel = (key, options, { get = () => job[key], put = (v) => ({ [key]: v }) } = {}) => {
    const s = h('select', { 'data-k': key });
    for (const o of options) s.appendChild(h('option', { value: String(o.value), text: o.label }));
    const sync = () => { s.value = String(get()); };
    sync(); refreshers.push(sync);
    s.addEventListener('change', () => set(put(s.value)));
    s.addEventListener('keydown', (e) => e.stopPropagation());
    return s;
  };
  const segs = [];
  const segK = (key, options) => {
    const box = h('div', { class: 'seg', 'data-k': key });
    const sync = () => box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(job[key])));
    for (const o of options) {
      const b = h('button', { type: 'button', 'data-v': String(o.value), title: o.tip || o.label, html: `${icon(o.icon)}<span>${o.label}</span>` });
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => set({ [key]: o.value }));
      box.appendChild(b);
    }
    sync(); refreshers.push(sync);
    segs.push(sync);
    return box;
  };
  const sw =(key, label, ic, { tip = '', when = null } = {}) => {
    const inp = h('input', { type: 'checkbox', 'data-k': key });
    const sync = () => { inp.checked = !!job[key]; };
    sync(); refreshers.push(sync);
    inp.addEventListener('change', () => set({ [key]: inp.checked }));
    return row(ic, label, h('label', { class: 'pr-switch', title: tip || label }, inp, h('span')), { tip, when, cls: 'pr-toggle' });
  };
  /** Number field; mm fields show in the chosen unit. */
  const numK = (key, { min, max, step = 1, unit = '', mm = false, label = '' }) => {
    const inp = h('input', { type: 'number', 'data-k': key, step: String(step), title: label });
    const u = h('span', { class: 'pr-unit' });
    const shown = () => (mm ? showUnit(job[key], job.unit) : job[key]);
    const sync = () => { inp.value = String(shown()); u.textContent = mm ? job.unit : unit; inp.step = mm && job.unit === 'in' ? '0.05' : String(step); };
    const commit = (v) => { if (!Number.isFinite(v)) return sync(); let x = mm ? fromUnit(v, job.unit) : v; x = Math.min(max, Math.max(min, x)); set({ [key]: x }); sync(); };
    const stepBy = (k) => commit(Number(inp.value) + k * Number(inp.step || step));
    const minus = h('button', { type: 'button', title: t('cmd.smaller'), html: icon('minus') });
    const plus = h('button', { type: 'button', title: t('cmd.bigger'), html: icon('plus') });
    minus.addEventListener('click', () => stepBy(-1));
    plus.addEventListener('click', () => stepBy(1));
    inp.addEventListener('change', () => commit(Number(inp.value)));
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commit(Number(inp.value)); });
    sync(); refreshers.push(sync);
    return h('div', { class: 'pr-num' }, minus, inp, u, plus);
  };
  const txt = (key, { tip = '', live = true } = {}) => {
    const inp = h('input', { type: 'text', 'data-k': key, title: tip, spellcheck: 'false' });
    const sync = () => { if (inp.ownerDocument.activeElement !== inp) inp.value = job[key]; };
    sync(); refreshers.push(sync);
    inp.addEventListener(live ? 'input' : 'change', () => set({ [key]: inp.value }));
    inp.addEventListener('keydown', (e) => e.stopPropagation());
    return inp;
  };
  const radio = (key, value, ic, label, { when = null } = {}) => {
    const inp = h('input', { type: 'radio', name: `pr-${key}`, 'data-k': key, value });
    const sync = () => { inp.checked = job[key] === value; };
    sync(); refreshers.push(sync);
    inp.addEventListener('change', () => { if (inp.checked) set({ [key]: value, page: 0 }); });
    const lbl = h('span', { class: 'pr-lbl', 'data-label': value, html: `${icon(ic)}<span></span>` });
    lbl.lastChild.textContent = label;
    const r = h('label', { class: 'pr-row pr-radio', title: label }, inp, lbl);
    r.labelText = lbl.lastChild;
    if (when) whens.push([r, when]);
    return r;
  };
  const group = (id, ic, title, rows) => {
    const g = h('section', { class: `pr-group${collapsed[id] ? ' collapsed' : ''}`, 'data-group': id });
    const head = h('h3', { title: t('ps.fold'), html: `${icon(ic)}<span></span><span class="pr-fold">${icon('prFold')}</span>` });
    head.children[1].textContent = title;
    head.addEventListener('click', () => {
      g.classList.toggle('collapsed');
      collapsed[id] = g.classList.contains('collapsed');
      try { localStorage.setItem(GROUPS_KEY, JSON.stringify(collapsed)); } catch { /* */ }
    });
    g.append(head, h('div', { class: 'pr-rows' }, ...rows.filter(Boolean)));
    return g;
  };

  const shows = d.customShows || [];
  const selCount = () => store.slideSelection.length;
  const isHandouts = () => job.what === 'handouts';
  const duplexOk = () => direct && job.printer !== '__system' && (printers.duplexPrinters || []).includes(job.printer || printers.defaultPrinter);
  const jobControls = () => direct && job.printer !== '__system';
  let rangeInput = null;
  let selRadio = null;

  function buildOptions() {
    whens.length = 0; refreshers = []; segs.length = 0;
    const paperLabel = (id) => (id === 'slide' ? t('ps.paperSlide') : id === 'custom' ? t('ps.paperCustom') : `${PAPERS[id].label} (${PAPERS[id].w} × ${PAPERS[id].h} mm)`);
    rangeInput = txt('rangeText', { tip: t('ps.rangeTip') });
    selRadio = S ? radio('range', 'selection', 'prSelection', t('ps.rangeSelection', { n: selCount() }), { when: () => selCount() > 0 }) : null;
    const colA = h('div', { class: 'pr-col' },
      group('printer', 'print', t('ps.gPrinter'), [
        direct
          ? row('print', t('ps.printer'), sel('printer', [{ value: '', label: t('ps.defaultPrinter', { name: printers.defaultPrinter || '-' }) }, ...printers.printers.map((p) => ({ value: p, label: p })), { value: '__system', label: t('ps.systemDialog') }]))
          : row('print', t('ps.printer'), h('span', { class: 'pr-lbl', text: P.isDesktop ? t('ps.systemDialog') : t('ps.browserDialog') })),
        row('prCopies', t('ps.copies'), numK('copies', { min: 1, max: 999, label: t('ps.copies') }), { when: jobControls, tip: direct ? t('ps.copies') : t('ps.copiesWeb') }),
        sw('collate', t('ps.collate'), 'prCollate', { tip: t('ps.collateTip'), when: () => jobControls() && job.copies > 1 }),
        row('prDuplex', t('ps.duplex'), sel('duplex', [{ value: 'none', label: t('ps.duplexNone') }, { value: 'long', label: t('ps.duplexLong') }, { value: 'short', label: t('ps.duplexShort') }]), { when: duplexOk, tip: direct ? t('ps.duplexNo') : t('ps.copiesWeb') }),
      ]),
      group('pages', 'prAll', t('ps.gPages'), [
        radio('range', 'all', 'prAll', S ? t('ps.rangeAll') : t('ps.rangeAllPages')),
        S && radio('range', 'current', 'prCurrent', t('ps.rangeCurrent')),
        selRadio,
        radio('range', 'custom', 'prCustom', t('ps.rangeCustom')),
        row('prCustom', S ? t('ps.slides') : t('ps.pagesLabel'), rangeInput, { tip: t('ps.rangeTip'), when: () => job.range === 'custom' }),
        S && radio('range', 'show', 'prShow', t('ps.rangeShow'), { when: () => shows.length > 0 }),
        S && row('prShow', t('ps.show'), sel('show', shows.length ? shows.map((s) => ({ value: s.id, label: s.name })) : [{ value: '', label: t('ps.noShows') }]), { when: () => job.range === 'show' && shows.length > 0 }),
        S && sw('hidden', t('ps.hidden'), 'prHidden'),
        sw('reverse', t('ps.reverse'), 'prReverse'),
        row('info', t('ps.total'), h('span', { class: 'pr-lbl pr-total', text: '' })),
      ]),
      group('hf', 'prHeader', t('ps.gHf'), [
        sw('hfDate', t('ps.date'), 'prDate'),
        row('prDate', t('ps.dateKind'), segK('dateMode', [{ value: 'auto', label: t('ps.dateAuto'), icon: 'refresh' }, { value: 'fixed', label: t('ps.dateFixed'), icon: 'lock' }]), { tip: t('ps.date'), when: () => job.hfDate }),
        row('prDateFormat', t('ps.dateFormat'), sel('dateFormat', DATE_FORMATS.map((f) => ({ value: f, label: formatDate(now, f, lang) }))), { when: () => job.hfDate && job.dateMode === 'auto' }),
        row('prDate', t('ps.dateText'), txt('dateFixed', { tip: t('ps.dateText') }), { when: () => job.hfDate && job.dateMode === 'fixed' }),
        sw('pageNum', t('ps.pageNum'), 'prPageNum'),
        row('prNumPos', t('ps.pageNumPos'), sel('pageNumPos', PAGE_NUM_POS.map((p) => ({ value: p, label: t(`ps.pos_${p}`) }))), { when: () => job.pageNum }),
        row('prHeader', t('ps.header'), txt('header', { tip: t('ps.fieldsTip') }), { tip: t('ps.fieldsTip') }),
        row('prFooter', t('ps.footer'), txt('footer', { tip: t('ps.fieldsTip') }), { tip: t('ps.fieldsTip') }),
        S && row('prScope', t('ps.hfScope'), sel('hfScope', [{ value: 'handouts', label: t('ps.scopeHandouts') }, { value: 'all', label: t('ps.scopeAll') }])),
        row('prWatermark', t('ps.watermark'), txt('watermark', { tip: t('ps.watermark') })),
      ]),
    );
    const colB = h('div', { class: 'pr-col' },
      group('layout', 'prWhat', t('ps.gLayout'), [
        S && row('prWhat', t('ps.what'), sel('what', [
          { value: 'slides', label: t('ps.whatSlides') }, { value: 'notes', label: t('ps.whatNotes') },
          ...HANDOUTS.map((n) => ({ value: `h${n}`, label: t('ps.whatHandouts', { n }) })), { value: 'outline', label: t('ps.whatOutline') },
        ], { get: () => (job.what === 'handouts' ? `h${job.perPage}` : job.what), put: (v) => (v.startsWith('h') ? { what: 'handouts', perPage: Number(v.slice(1)), page: 0 } : { what: v, page: 0 }) })),
        S && row('prOrderH', t('ps.order'), segK('handoutOrder', [{ value: 'horizontal', label: t('ps.orderH'), icon: 'prOrderH', tip: t('ps.orderHTip') }, { value: 'vertical', label: t('ps.orderV'), icon: 'prOrderV', tip: t('ps.orderVTip') }]), { when: () => isHandouts() && job.perPage > 1 && job.perPage !== 3 }),
        S && row('prPlaceCenter', t('ps.placement'), segK('placement', [{ value: 'center', label: t('ps.placeCenter'), icon: 'prPlaceCenter' }, { value: 'top', label: t('ps.placeTop'), icon: 'prPlaceTop' }]), { when: isHandouts }),
        S && row('prNotesFont', t('ps.notesFont'), numK('notesFont', { min: 6, max: 48, unit: 'pt', label: t('ps.notesFont') }), { when: () => job.what === 'notes' }),
        S && row('prOutline', t('ps.outlineLevel'), segK('outlineLevel', [{ value: 'all', label: t('ps.outlineAll'), icon: 'prOutline' }, { value: 'titles', label: t('ps.outlineTitles'), icon: 'text' }]), { when: () => job.what === 'outline' }),
        row('prNup', t('ps.nup'), sel('nup', NUP.map((n) => ({ value: n, label: String(n) })), { put: (v) => ({ nup: Number(v), page: 0 }) })),
        row('prOrderH', t('ps.nupOrder'), segK('nupOrder', [{ value: 'horizontal', label: t('ps.orderH'), icon: 'prOrderH', tip: t('ps.orderHTip') }, { value: 'vertical', label: t('ps.orderV'), icon: 'prOrderV', tip: t('ps.orderVTip') }]), { when: () => job.nup > 1 }),
        row('prColor', t('ps.color'), segK('color', [{ value: 'color', label: t('ps.colorColor'), icon: 'prColor' }, { value: 'gray', label: t('ps.colorGray'), icon: 'prGray' }, { value: 'bw', label: t('ps.colorBwShort'), icon: 'prBw', tip: t('ps.colorBw') }])),
        S && sw('background', t('ps.background'), 'prBackground'),
        S && sw('frame', t('ps.frame'), 'prFrame', { when: () => !isHandouts() && job.what !== 'outline' }),
        S && sw('highQuality', t('ps.quality'), 'prQuality', { tip: t('ps.qualityTip') }),
        S && sw('comments', t('ps.comments'), 'prComments', { tip: t('ps.commentsTip'), when: () => job.what === 'slides' || job.what === 'notes' }),
        S && sw('ink', t('ps.ink'), 'prInk'),
      ]),
      group('setup', 'prPaper', t('ps.gSetup'), [
        row('prPaper', t('ps.paper'), sel('paper', PAPER_IDS.filter((p) => S || p !== 'slide').map((p) => ({ value: p, label: paperLabel(p) })))),
        row('prWidth', t('ps.width'), numK('customW', { min: 20, max: 1500, mm: true, label: t('ps.width') }), { when: () => job.paper === 'custom' }),
        row('prHeight', t('ps.height'), numK('customH', { min: 20, max: 1500, mm: true, label: t('ps.height') }), { when: () => job.paper === 'custom' }),
        row('prUnit', t('ps.unit'), segK('unit', [{ value: 'mm', label: 'mm', icon: 'prUnit' }, { value: 'in', label: 'in', icon: 'prUnit' }]), { when: () => job.paper === 'custom' || job.margin === 'custom' }),
        row('prPortrait', t('ps.orientation'), segK('orient', [{ value: 'portrait', label: t('ps.portrait'), icon: 'prPortrait' }, { value: 'landscape', label: t('ps.landscape'), icon: 'prLandscape' }])),
        row('prMargins', t('ps.margins'), sel('margin', ['normal', 'narrow', 'wide', 'none', 'custom'].map((m) => ({ value: m, label: t(`ps.m${m[0].toUpperCase()}${m.slice(1)}`) })))),
        ...[['mTop', 'prMarginTop', 'ps.mTop'], ['mBottom', 'prMarginBottom', 'ps.mBottom'], ['mLeft', 'prMarginLeft', 'ps.mLeft'], ['mRight', 'prMarginRight', 'ps.mRight']]
          .map(([k, ic, label]) => row(ic, t(label), numK(k, { min: 0, max: 200, mm: true, label: t(label) }), { when: () => job.margin === 'custom' })),
        S && sw('center', t('ps.center'), 'prCenter', { when: () => job.what === 'slides' }),
        S && row('prScale', t('ps.scale'), segK('scaleMode', [{ value: 'fit', label: t('ps.scaleFit'), icon: 'prZoomFit' }, { value: 'percent', label: t('ps.scalePercent'), icon: 'prScale' }]), { tip: t('ps.scaleTip'), when: () => job.what === 'slides' }),
        row('prScale', S ? '%' : t('ps.scale'), numK('scale', { min: 10, max: 400, step: 5, unit: '%', label: t('ps.scale') }), { tip: S ? t('ps.scaleTip') : t('ps.scale'), when: () => job.what === 'slides' && job.scaleMode === 'percent' }),
      ]),
    );
    optionsBox.replaceChildren(colA, colB);
    refreshStates();
  }

  function refreshStates() {
    for (const [r, when] of whens) {
      const on = !!when();
      r.classList.toggle('pr-off', !on);
      r.querySelectorAll('input, select, button').forEach((x) => { x.disabled = !on; });
    }
    for (const f of segs) f();
    if (selRadio) selRadio.labelText.textContent = t('ps.rangeSelection', { n: selCount() });
    const bad = job.range === 'custom' && (S || source.count()) ? parseRange(job.rangeText, S ? d.slides.length : source.count()).errors : [];
    rangeInput.classList.toggle('pr-bad', bad.length > 0);
    rangeInput.title = bad.length ? t('ps.rangeBad', { list: bad.join(', ') }) : t('ps.rangeTip');
  }

  const optionsBox = h('div', { class: 'pr-options' });
  const sideFoot = h('div', { class: 'pr-sidebar-foot' },
    h('button', { type: 'button', 'data-act': 'saveDefault', title: t('ps.saveDefault'), html: `${icon('prSaveDefault')}<span>${t('ps.saveDefault')}</span>`, onclick: () => { settings.set(isDoc ? 'printDocSetup' : 'printDefaults', appDefaultOf(job)); toast(t('ps.savedDefault'), { kind: 'ok' }); } }),
    h('button', { type: 'button', 'data-act': 'reset', title: t('ps.reset'), html: `${icon('prReset')}<span>${t('ps.reset')}</span>`, onclick: () => { job = normalizeSetup(isDoc ? { ...DEFAULT_SETUP, ...DOC_BASE } : { ...DEFAULT_SETUP, orient: d.size.h > d.size.w ? 'portrait' : 'landscape' }); page = 0; for (const f of refreshers) f(); refreshStates(); schedule(); } }),
  );
  const preview = h('div', { class: 'print-preview' });
  const layout = h('div', { class: 'pr-layout print-layout' },
    h('style', { text: CSS }),
    h('div', { class: 'pr-side print-settings' }, optionsBox, sideFoot),
    h('div', { class: 'pr-view' }, preview));
  buildOptions();

  // ── navigation / zoom bar (in the dialog's bottom bar, left of the buttons) ──
  const navBtn = (ic, tip, act, fn) => h('button', { type: 'button', title: tip, 'data-act': act, html: icon(ic), onclick: fn });
  const pageNo = h('span', { class: 'pr-pageno' });
  const zoomV = h('span', { class: 'pr-zoomv' });
  const status = h('span', { class: 'pr-status' });
  const total = () => built?.sheets.length || 0;
  const go = (n) => { page = Math.max(0, Math.min(total() - 1, n)); renderPreview(); };
  const fitScale = () => {
    const mm = built.sheet;
    return Math.min(((preview.clientHeight || 560) - 32) / (mm.h * PX_PER_MM), ((preview.clientWidth || 700) - 32) / (mm.w * PX_PER_MM));
  };
  const zoomBy = (dir) => {
    const cur = zoom ?? fitScale();
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 1e-3) : [...ZOOMS].reverse().find((z) => z < cur - 1e-3);
    zoom = next ?? cur;
    renderPreview();
  };
  const navbar = h('div', { class: 'pr-navbar' },
    navBtn('prFirst', t('ps.first'), 'first', () => go(0)),
    navBtn('prPrev', t('ps.prev'), 'prev', () => go(page - 1)),
    pageNo,
    navBtn('prNext', t('ps.next'), 'next', () => go(page + 1)),
    navBtn('prLast', t('ps.last'), 'last', () => go(total() - 1)),
    h('span', { class: 'pr-sep' }),
    navBtn('zoomOut', t('ps.zoomOut'), 'zoomOut', () => zoomBy(-1)),
    zoomV,
    navBtn('zoomIn', t('ps.zoomIn'), 'zoomIn', () => zoomBy(1)),
    navBtn('prZoomFit', t('ps.zoomFit'), 'zoomFit', () => { zoom = null; renderPreview(); }),
    status);

  const mediaUrl = (id) => store.mediaUrl(id);
  const labels = { comments: t('ps.commentsTitle'), slide: t('ps.slide') };
  const sheetsFor = (doc, media = mediaUrl) => (isDoc ? source.build(job, doc, { now, lang }) : buildSheets(d, job, pickSlides(d, job, { currentId: store.slide?.id, selection: store.slideSelection }), { document: doc, mediaUrl: media, lang, title: d.title || t('untitled'), now, labels }));
  /** A document source is laid out (pictures loaded, breaks measured) before its pages are built. */
  const prepare = async (doc) => { if (isDoc) await source.layout(job, doc, { now, lang }); };

  let pending = 0;
  function schedule() {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(rebuild);
  }
  let generation = 0;
  async function rebuild() {
    const g = ++generation;
    if (isDoc) { status.textContent = t('ps.preparing'); await prepare(preview.ownerDocument); }
    if (g !== generation) return;
    built = null;
    renderPreview();
  }

  // the print window is an OS window whose size settles after the first render (and the user may
  // resize it): fit the page again whenever the preview's box changes, so the gaps stay equal
  let lastBox = '';
  const refit = () => {
    const box = `${preview.clientWidth}x${preview.clientHeight}`;
    if (!preview.isConnected || box === lastBox || !preview.clientWidth) return;
    renderPreview();
  };
  try {
    const RO = preview.ownerDocument.defaultView?.ResizeObserver || window.ResizeObserver;
    new RO(() => requestAnimationFrame(refit)).observe(preview);
  } catch { /* no ResizeObserver: the first fit stays */ }

  function renderPreview() {
    const doc = preview.ownerDocument;
    lastBox = `${preview.clientWidth}x${preview.clientHeight}`;
    if (!built) built = sheetsFor(doc);
    const n = built.sheets.length;
    page = Math.max(0, Math.min(page, n - 1));
    const mm = built.sheet;
    const k = zoom ?? fitScale();
    preview.replaceChildren();
    const wrap = doc.createElement('div');
    wrap.className = 'pr-sheetwrap';
    wrap.style.width = `${mm.w * PX_PER_MM * k}px`;
    wrap.style.height = `${mm.h * PX_PER_MM * k}px`;
    wrap.dataset.ratio = (mm.w / mm.h).toFixed(4);
    if (n) {
      const pg = built.sheets[page];
      pg.style.transformOrigin = '0 0';
      pg.style.transform = `scale(${k})`;
      pg.style.position = 'absolute';
      pg.style.left = '0'; pg.style.top = '0';
      wrap.appendChild(pg);
      preview.appendChild(wrap);
    } else {
      const e = doc.createElement('div');
      e.className = 'pr-empty';
      e.innerHTML = `${icon('info')}<span></span>`;
      e.lastChild.textContent = isDoc && !source.count() ? t('ps.preparing') : t('ps.empty');
      preview.appendChild(e);
    }
    pageNo.textContent = t('ps.page', { n: n ? page + 1 : 0, total: n });
    zoomV.textContent = `${Math.round(k * 100)}%`;
    const [first, prev, next, last] = navbar.querySelectorAll('button');
    first.disabled = prev.disabled = page <= 0;
    next.disabled = last.disabled = page >= n - 1;
    const sum = t('ps.summary', { sheets: n, pages: built.pages });
    status.textContent = `${sum} · ${Math.round(mm.w * 10) / 10} × ${Math.round(mm.h * 10) / 10} mm`;
    const tot = optionsBox.querySelector('.pr-total');
    if (tot) tot.textContent = sum;
    for (const b of ctx?.footer?.querySelectorAll('button[data-job]') || []) b.disabled = !n;
  }

  /** The print view: every sheet in a .print-sheet that the print CSS shows alone. */
  async function mountSheet(media = mediaUrl) {
    const doc = ctx.el.ownerDocument;
    await prepare(doc);
    doc.querySelectorAll('.print-sheet, style.print-page-css').forEach((x) => x.remove());
    const b = sheetsFor(doc, media);
    const sheet = doc.createElement('div');
    sheet.className = 'print-sheet';
    sheet.style.display = 'none';
    b.sheets.forEach((p, i) => {
      if (i < b.sheets.length - 1) { p.style.pageBreakAfter = 'always'; p.style.breakAfter = 'page'; }
      sheet.appendChild(p);
    });
    const css = doc.createElement('style');
    css.className = 'print-page-css';
    css.textContent = `@page{size:${b.sheet.w}mm ${b.sheet.h}mm;margin:0}@media print{html,body{background:#fff!important;width:auto!important;height:auto!important;overflow:visible!important;margin:0!important}body>*:not(.print-sheet),html.dialog-window body>.dialog-overlay:not(.print-sheet){display:none!important}.print-sheet{display:block!important}.print-sheet>.pp-page{transform:none!important;height:${b.sheet.h - 0.5}mm!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;   // a hair short of the paper: an exact fit spills a blank last page
    doc.head.appendChild(css);
    doc.body.appendChild(sheet);
    return { sheet, css, built: b };
  }
  const unmount = (m) => { m.sheet.remove(); m.css.remove(); };
  async function waitImages(root) {
    await Promise.all([...root.querySelectorAll('img')].map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; setTimeout(r, 4000); }))));
  }
  const pjob = (b) => ({
    printer: job.printer === '__system' ? '' : job.printer, copies: job.copies, widthMm: b.sheet.w, heightMm: b.sheet.h,
    gray: job.color !== 'color', color: job.color, collate: job.collate, duplex: duplexOk() ? job.duplex : 'none',
  });
  /** The document keeps the settings it was last printed with (saved in the file). */
  function remember() {
    if (isDoc) { settings.set('printDocSetup', appDefaultOf(job)); return; }
    const cur = store.doc;
    if (!cur || cur !== d || store.readOnly || sameSetup(cur.print, job)) return;
    const keep = docSetupOf(job);
    store.change(t('ps.remember'), (doc) => { doc.print = keep; }, { silent: true });
  }
  const isWindow = () => P.isDesktop && ctx.el.ownerDocument !== document;
  const hook = () => window.__msmPrintTest || null;

  async function doPrint() {
    const fileLike = printers.filePrinters?.includes(job.printer) || (!job.printer && printers.filePrinters?.includes(printers.defaultPrinter));
    if (fileLike && direct) return doPdf();
    const m = await mountSheet();
    await waitImages(m.sheet);
    let keepSheet = false;
    try {
      if (hook()?.onPrint) { await hook().onPrint(pjob(m.built), m.sheet); remember(); return true; }
      if (direct && job.printer !== '__system' && isWindow()) {
        await P.invoke('print_direct', { label: 'dialog-print-overlay', job: pjob(m.built) });
        toast(t('ps.printed'), { kind: 'ok' });
        remember();
        return true;
      }
      // macOS / Linux: the system print dialog of this window (WKWebView ignores window.print()).
      // That dialog prints after this returns, so the sheet (hidden on screen) and the window stay.
      if (printers.systemDialog && isWindow()) {
        keepSheet = true;
        await P.invoke('print_direct', { label: 'dialog-print-overlay', job: pjob(m.built) });
        remember();
        return false;
      }
      ctx.el.ownerDocument.defaultView.print();
      remember();
      return true;
    } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return false; } finally { if (!keepSheet) unmount(m); }
  }

  async function doPdf() {
    const name = `${(d.title || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_')}.pdf`;
    try {
      // the Windows webview PrintToPdf (Windows). macOS / Linux have no print_pdf: the picture PDF below.
      if (isWindow() && (direct || hook()?.pdfPath)) {
        const path = hook()?.pdfPath || await P.pickSavePath(name, P.FILTERS.pdf);
        if (!path) return false;
        const m = await mountSheet();
        await waitImages(m.sheet);
        try { await P.invoke('print_pdf', { label: 'dialog-print-overlay', job: pjob(m.built), path }); } finally { unmount(m); }
        toast(t('dlg.exported', { path }), { kind: 'ok' });
        remember();
        return true;
      }
      // web (or a dialog kept in the page): a PDF of sheet pictures
      status.textContent = t('ps.preparing');
      if (isDoc) { await source.inlinePictures(); await prepare(document); }
      const b = sheetsFor(document, (id) => mediaDataUrl(store.media.get(id)));
      const pages = [];
      for (const s of b.sheets) {
        s.style.transform = 'none';
        pages.push(await sheetToJpeg(s, b.sheet, 150));
      }
      const bytes = pdfFromJpegPages(pages, { title: d.title || '' });
      if (hook()?.onPdf) await hook().onPdf(bytes);
      else {
        const target = await P.pickSavePath(name, P.FILTERS.pdf);
        if (!target) return false;
        const where = await P.writeFile(target, bytes, 'application/pdf');
        toast(t('dlg.exported', { path: where }), { kind: 'ok' });
      }
      remember();
      return true;
    } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return false; } finally { if (isDoc) rebuild(); else renderPreview(); }
  }

  const ctx = openDialog({ id: 'print', title: isDoc ? `${t('ps.print')} — ${source.title}` : t('ps.print'), icon: 'print', size: 'xxl', className: 'print-dialog-box', bodyClass: 'no-pad', body: layout, buttons: [
    { label: t('ps.toPdf'), icon: 'pdf', primary: pdf, id: 'pr-pdf', action: async () => ((await doPdf()) ? undefined : false) },
    ...(pdf ? [] : [{ label: t('ps.print'), icon: 'print', primary: true, id: 'pr-print', action: async () => ((await doPrint()) ? undefined : false) }]),
    { label: t('ps.close'), icon: 'close', value: null },
  ] });
  ctx.body.style.padding = '0';
  ctx.footer?.querySelectorAll('#pr-pdf, #pr-print').forEach((b) => { b.dataset.job = '1'; });
  ctx.footer?.prepend(navbar, h('span', { class: 'spacer' }));
  layout.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'PageDown') { e.preventDefault(); go(page + 1); }
    else if (e.key === 'PageUp') { e.preventDefault(); go(page - 1); }
  });
  setTimeout(rebuild, 80);
  setTimeout(() => (isDoc ? null : renderPreview()), 400);
  return ctx;
}
