// Package exportdoc — File › Export…: one dialog (an OS window on the desktop) for every export format
// with a slide range that applies to all of them.
//   Formats   HTML (document | presentation player), DOCX (document | handouts), PDF (slides | document |
//             notes pages | handouts | outline), Markdown, Pictures (PNG JPEG SVG GIF TIFF BMP EMF)
//   Range     All / Current / Selected / Custom pages — a page-range field ("1-3, 5, 8-") and a picker of
//             slide thumbnails with check boxes (Select All / None); a bad range marks the field (tooltip)
//             and disables Export
//   Options   notes, hidden slides, slide numbers, contents, front matter, pictures embedded or as separate
//             files (desktop: a folder next to the file; web: one .zip), slide pictures only, picture format,
//             max. width, resolution, paper / orientation / margins, PDF options, handout layouts
// exportDialog(preset) opens it; runExport(state) does the work (progress popup, native save dialog on the
// desktop, a download on the web).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, progressBox, toast, alertBox } from '../editor/dialogs.js';
import { h, select, check, seg } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { zipStore } from '../io/zip.js';
import { deckContent, chooseSlides, rangeText, picturesOf, safeName } from './content.js';

const getMedia = (id) => store.media.get(id);
// tests: window.__msmExportTest = { dir } — the desktop writes into that folder instead of asking (no native dialog)
const testHook = () => (typeof window !== 'undefined' && window.__msmExportTest) || null;
const savePath = (name, filters) => (P.isDesktop && testHook()?.dir ? Promise.resolve(P.joinPath(testHook().dir, name)) : P.pickSavePath(name, filters));
const folderPath = () => (P.isDesktop && testHook()?.dir ? Promise.resolve(testHook().dir) : P.pickFolder());
const enc = new TextEncoder();
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const FORMATS = [
  { id: 'html', icon: 'xdHtmlDoc', label: 'xd.fHtml', tip: 'xd.fHtmlTip', kinds: ['document', 'player'] },
  { id: 'word', icon: 'xdWordDoc', label: 'xd.fDocx', tip: 'xd.fDocxTip', kinds: ['document', 'handouts'] },
  { id: 'pdf', icon: 'xdPdfDoc', label: 'xd.fPdf', tip: 'xd.fPdfTip', kinds: ['slides', 'document', 'notes', 'handouts', 'outline'] },
  { id: 'md', icon: 'xdMarkdown', label: 'xd.fMd', tip: 'xd.fMdTip', kinds: ['document'] },
  { id: 'images', icon: 'xdImages', label: 'xd.fImages', tip: 'xd.fImagesTip', kinds: [] },
];
const KIND = {
  document: { icon: 'xdDocument', label: 'xd.kDocument', tip: 'xd.kDocumentTip' },
  player: { icon: 'xdPlayer', label: 'xd.kPlayer', tip: 'xd.kPlayerTip' },
  handouts: { icon: 'xdHandouts', label: 'xd.kHandouts', tip: 'xd.kHandoutsTip' },
  slides: { icon: 'xdSlides', label: 'xd.kSlides', tip: 'xd.kSlidesTip' },
  notes: { icon: 'xdNotesPages', label: 'xd.kNotes', tip: 'xd.kNotesTip' },
  outline: { icon: 'xdOutline', label: 'xd.kOutline', tip: 'xd.kOutlineTip' },
};
const RANGES = [['all', 'xd.rAll', 'xd.rAllTip', 'xdRangeAll'], ['current', 'xd.rCurrent', 'xd.rCurrentTip', 'xdThisSlide'], ['selected', 'xd.rSelected', 'xd.rSelectedTip', 'xdSelSlides'], ['custom', 'xd.rCustom', 'xd.rCustomTip', 'xdRangeCustom']];
const FMT_ICON = (v) => `xdFmt${v[0].toUpperCase()}${v.slice(1)}`;
const IMG_TYPES = ['png', 'jpeg', 'svg', 'gif', 'tiff', 'bmp', 'emf'];
const HANDOUT_LAYOUTS = ['notesNext', 'blankNext', 'notesBelow', 'blankBelow', 'outline'];

const DEFAULTS = {
  format: 'html', kinds: { html: 'document', word: 'document', pdf: 'slides', md: 'document' },
  range: 'all', text: '', hidden: false,
  notes: true, slideNumbers: true, toc: true, wordToc: false, frontMatter: true, pageBreaks: false,
  images: 'embed', content: 'text', embedStyle: 'reference', imgFormat: 'png', maxWidth: 1280, scale: 1.5,
  paper: 'a4', orient: 'portrait', margins: 'normal',
  handoutLayout: 'notesNext', handoutLink: false, perPage: 6,
  pdf: { bookmarks: 'slides', tags: true, pdfa: false, comments: false, ink: true, quality: 'standard' }, textPdf: true,
  imgType: 'png', quality: 90,
};
const REMEMBERED = ['notes', 'slideNumbers', 'toc', 'wordToc', 'frontMatter', 'pageBreaks', 'images', 'content', 'embedStyle', 'imgFormat', 'maxWidth', 'scale', 'paper', 'orient', 'margins', 'handoutLayout', 'perPage', 'imgType', 'quality', 'textPdf'];

const CSS = `.xd-wrap{display:grid;grid-template-columns:132px minmax(0,1fr);gap:14px;min-height:430px}
.xd-formats{display:flex;flex-direction:column;gap:6px;border-right:1px solid var(--border);padding-right:12px}
.xd-fmt{display:flex;align-items:center;gap:8px;height:42px;padding:0 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;font-size:13px;text-align:left;white-space:nowrap}
.xd-fmt svg{width:24px;height:24px;flex:none}.xd-fmt:hover{border-color:var(--accent)}
.xd-fmt.active{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);background:var(--bg-selected)}
.xd-opts{display:flex;flex-direction:column;gap:var(--dlg-gap,8px);min-width:0}
.xd-opts .dlg-row{grid-template-columns:118px minmax(0,1fr)}
.xd-opts .dlg-row>.dlg-label{white-space:nowrap}
.xd-seg{display:flex;flex-wrap:wrap;gap:4px}
.xd-seg button{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border:1px solid var(--input-border,var(--border));border-radius:5px;background:var(--input-bg,var(--bg-tertiary));color:var(--text-primary);cursor:pointer;font-size:12px;white-space:nowrap}
.xd-seg button svg{width:16px;height:16px;flex:none}.xd-seg button.on{border-color:var(--accent);background:var(--bg-selected);box-shadow:inset 0 0 0 1px var(--accent)}
.xd-checks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px}
.xd-checks .dlg-check{white-space:normal!important;align-items:flex-start!important;line-height:1.3}.xd-checks .dlg-check input{margin-top:1px!important}
.xd-range-text{height:26px;flex:1 1 auto;min-width:0}.xd-range-text.invalid{border-color:var(--danger,#e5484d)!important;box-shadow:0 0 0 1px var(--danger,#e5484d)}
.xd-count{font-size:12px;color:var(--text-secondary);white-space:nowrap;min-width:72px;text-align:right}
.xd-tool{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border:1px solid var(--border);border-radius:5px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;font-size:12px;white-space:nowrap}.xd-tool svg{width:16px;height:16px}
.xd-picker{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:6px;max-height:196px;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:6px;background:var(--bg-primary)}
.xd-thumb{position:relative;display:flex;flex-direction:column;gap:2px;padding:3px;border:1px solid var(--border);border-radius:5px;cursor:pointer;background:var(--bg-tertiary)}
.xd-thumb.on{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}
.xd-thumb canvas,.xd-thumb .xd-ph{width:100%;height:auto;aspect-ratio:var(--ar,16/9);background:#fff;border-radius:2px;display:block}
.xd-thumb .xd-tl{display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text-secondary)}.xd-thumb input{margin:0}
.xd-thumb.hidden-slide canvas{opacity:.55}
.xd-sep{height:1px;background:var(--border);margin:2px 0}`;

let _thumbs = new WeakMap();   // slide → canvas (kept while the dialog lives)

/** The current state merged from the remembered options and a preset. */
function initialState(preset = {}) {
  const saved = settings.get('exportDoc') || {};
  const st = structuredClone(DEFAULTS);
  for (const k of REMEMBERED) if (saved[k] !== undefined) st[k] = saved[k];
  if (saved.pdf) st.pdf = { ...st.pdf, ...saved.pdf };
  if (saved.format && FORMATS.some((f) => f.id === saved.format)) st.format = saved.format;
  if (saved.kinds) st.kinds = { ...st.kinds, ...saved.kinds };
  if (preset.format) st.format = preset.format;
  if (preset.kind) st.kinds[st.format] = preset.kind;
  if (preset.range) st.range = preset.range;
  if (preset.text != null) st.text = preset.text;
  if (preset.imgType) st.imgType = preset.imgType;
  if (st.range === 'selected' && (store.slideSelection?.length || 0) < 1) st.range = 'current';
  if (st.range === 'custom' && !st.text) st.text = rangeText(chooseSlides(store.doc, { range: 'selected', selection: store.slideSelection, currentId: store.slideId }).numbers);
  return st;
}
const remember = (st) => { const o = { format: st.format, kinds: st.kinds, pdf: st.pdf }; for (const k of REMEMBERED) o[k] = st[k]; settings.set('exportDoc', o); };

/** The slides the state chooses. */
export function stateSlides(st, doc = store.doc) {
  return chooseSlides(doc, { range: st.range, text: st.text, hidden: st.hidden, currentId: store.slideId, selection: store.slideSelection });
}

/** A segmented row of icon + label buttons (labels never cut: they wrap to a new line). */
function segBtns(items, value, onPick, testid) {
  const box = h('div', { class: 'xd-seg', role: 'radiogroup', 'data-testid': testid });
  for (const it of items) {
    const b = h('button', { type: 'button', class: it.value === value ? 'on' : '', 'data-value': it.value, title: it.tip || it.label, html: `${it.icon ? icon(it.icon) : ''}<span>${escapeHtml(it.label)}</span>` });
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); onPick(it.value); });
    box.appendChild(b);
  }
  return box;
}
const frow = (label, ctl, { tip = '', testid = '', top = false } = {}) => h('div', { class: `dlg-row${top ? ' top' : ''}`, title: tip || null, 'data-testid': testid || null }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ctl));
const chk = (label, value, on, testid, tip) => { const c = check(label, value, on); c.dataset.testid = testid; if (tip) c.title = tip; c.querySelector('input').dataset.testid = `${testid}-box`; return c; };

/** File › Export… — preset: { format, kind, range: 'all'|'current'|'selected'|'custom', text } */
export function exportDialog(preset = {}) {
  if (!store.doc) return null;
  _thumbs = new WeakMap();
  const st = initialState(preset);
  const doc = store.doc;
  const wrap = h('div', { class: 'xd-wrap', 'data-testid': 'xd-dialog' });
  const style = h('style', { text: CSS });
  const formats = h('div', { class: 'xd-formats', role: 'radiogroup', 'aria-label': t('xd.format') });
  const opts = h('div', { class: 'xd-opts' });
  wrap.append(style, formats, opts);
  let ctx = null;

  for (const f of FORMATS) {
    const b = h('button', { type: 'button', class: `xd-fmt${f.id === st.format ? ' active' : ''}`, 'data-format': f.id, title: t(f.tip), html: `${icon(f.icon)}<span>${escapeHtml(t(f.label))}</span>` });
    b.addEventListener('click', () => { st.format = f.id; formats.querySelectorAll('.xd-fmt').forEach((x) => x.classList.toggle('active', x === b)); render(); });
    formats.appendChild(b);
  }

  // ── range (kept across format changes) ──
  const rangeBox = h('div', { class: 'xd-range', style: 'display:flex;flex-direction:column;gap:var(--dlg-gap,8px)' });
  const countEl = h('span', { class: 'xd-count', 'data-testid': 'xd-count' });
  const rangeInput = h('input', { type: 'text', class: 'xd-range-text', 'data-testid': 'xd-range-text', placeholder: '1-3, 5, 8-', spellcheck: 'false' });
  const picker = h('div', { class: 'xd-picker', 'data-testid': 'xd-picker' });
  picker.style.setProperty('--ar', `${doc.size.w}/${doc.size.h}`);
  const customRows = h('div', { style: 'display:flex;flex-direction:column;gap:var(--dlg-gap,8px)' });
  const allBtn = h('button', { type: 'button', class: 'xd-tool', 'data-testid': 'xd-select-all', title: t('xd.selectAll'), html: `${icon('xdCheckAll')}<span>${escapeHtml(t('xd.selectAll'))}</span>` });
  const noneBtn = h('button', { type: 'button', class: 'xd-tool', 'data-testid': 'xd-select-none', title: t('xd.selectNone'), html: `${icon('xdCheckNone')}<span>${escapeHtml(t('xd.selectNone'))}</span>` });
  rangeInput.value = st.text;
  rangeInput.addEventListener('keydown', (e) => e.stopPropagation());
  rangeInput.addEventListener('input', () => { st.text = rangeInput.value; validate(); syncPicker(); });
  allBtn.addEventListener('click', () => { st.text = rangeText(doc.slides.map((_, i) => i + 1)); rangeInput.value = st.text; validate(); syncPicker(); });
  noneBtn.addEventListener('click', () => { st.text = ''; rangeInput.value = ''; validate(); syncPicker(); });
  customRows.append(
    frow(t('xd.pages'), h('div', { style: 'display:flex;gap:6px;align-items:center;flex:1;min-width:0' }, rangeInput, allBtn, noneBtn), { tip: t('xd.pagesTip'), testid: 'xd-pages-row' }),
    picker,
  );
  const rangeSeg = segBtns(RANGES.map(([v, l, tip, ic]) => ({ value: v, label: t(l), tip: t(tip), icon: ic })), st.range, (v) => {
    st.range = v;
    if (v === 'custom' && !st.text) { st.text = rangeText(chooseSlides(doc, { range: 'selected', selection: store.slideSelection, currentId: store.slideId }).numbers); rangeInput.value = st.text; }
    customRows.hidden = v !== 'custom';
    if (v === 'custom') buildPicker();
    validate();
  }, 'xd-range');
  rangeBox.append(frow(t('xd.range'), h('div', { style: 'display:flex;gap:8px;align-items:center;flex:1;min-width:0;justify-content:space-between' }, rangeSeg, countEl)), customRows);
  customRows.hidden = st.range !== 'custom';

  function buildPicker() {
    if (picker.childElementCount) { syncPicker(); return; }
    doc.slides.forEach((s, i) => {
      const box = h('input', { type: 'checkbox', 'data-n': String(i + 1) });
      const tile = h('label', { class: `xd-thumb${s.hidden ? ' hidden-slide' : ''}`, 'data-n': String(i + 1), title: t('xd.slideN', { n: i + 1 }) }, h('div', { class: 'xd-ph' }), h('span', { class: 'xd-tl' }, box, String(i + 1)));
      box.addEventListener('change', () => {
        const nums = new Set(stateSlides({ ...st, range: 'custom' }).numbers);
        if (box.checked) nums.add(i + 1); else nums.delete(i + 1);
        st.text = rangeText([...nums]);
        rangeInput.value = st.text;
        validate(); syncPicker();
      });
      picker.appendChild(tile);
    });
    syncPicker();
    drawThumbs();
  }
  async function drawThumbs() {
    const { slideToCanvas } = await import('../io/rasterize.js');
    for (const tile of picker.children) {
      const s = doc.slides[Number(tile.dataset.n) - 1];
      if (!s || !tile.isConnected) return;   // the dialog was closed
      try {
        let cv = _thumbs.get(s);
        if (!cv) { cv = await slideToCanvas(s, doc, getMedia, 160, { background: '#ffffff' }); _thumbs.set(s, cv); }
        const ph = tile.querySelector('.xd-ph, canvas');
        if (ph && ph.tagName !== 'CANVAS') { const c = cv.cloneNode(); c.getContext('2d').drawImage(cv, 0, 0); ph.replaceWith(c); }
      } catch { /* placeholder stays */ }
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  function syncPicker() {
    const r = parseOk();
    const on = new Set(r ? r.numbers : []);
    for (const tile of picker.children) { const n = Number(tile.dataset.n); const b = tile.querySelector('input'); b.checked = on.has(n); tile.classList.toggle('on', on.has(n)); }
  }
  const parseOk = () => { const r = stateSlides({ ...st, range: 'custom' }); return r.errors.length ? null : r; };
  function validate() {
    const r = stateSlides(st);
    const bad = r.errors.filter((e) => e !== 'empty');
    const invalid = st.range === 'custom' && bad.length > 0;
    rangeInput.classList.toggle('invalid', invalid);
    rangeInput.title = invalid ? t('xd.badRange', { bad: bad.join(', '), max: doc.slides.length }) : t('xd.pagesTip');
    rangeInput.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    const n = r.errors.length ? 0 : r.slides.length;
    countEl.textContent = r.errors.includes('empty') || !n ? t('xd.emptyRange') : n === 1 ? t('xd.count1') : t('xd.count', { n });
    const ok = !r.errors.length && n > 0;
    const btn = ctx?.q('#xd-ok');
    if (btn) { btn.disabled = !ok; btn.title = ok ? '' : (invalid ? rangeInput.title : t('xd.emptyRange')); }
    return ok;
  }

  // ── options per format ──
  function render() {
    opts.innerHTML = '';
    opts.appendChild(rangeBox);
    opts.appendChild(h('div', { class: 'xd-sep' }));
    const f = FORMATS.find((x) => x.id === st.format);
    if (f.kinds.length > 1) opts.appendChild(frow(t('xd.kind'), segBtns(f.kinds.map((k) => ({ value: k, label: t(KIND[k].label), tip: t(KIND[k].tip), icon: KIND[k].icon })), st.kinds[f.id], (v) => { st.kinds[f.id] = v; render(); }, 'xd-kind')));
    const kind = st.kinds[f.id] || 'document';
    const inc = [];
    const add = (...rows) => rows.forEach((r) => r && opts.appendChild(r));
    const hiddenChk = chk(t('xd.hidden'), st.hidden, (v) => { st.hidden = v; validate(); }, 'xd-hidden', t('xd.rAllTip'));
    const notesChk = chk(t('xd.notes'), st.notes, (v) => { st.notes = v; }, 'xd-notes');
    const numChk = chk(t('xd.slideNumbers'), st.slideNumbers, (v) => { st.slideNumbers = v; }, 'xd-numbers');
    const docLike = (f.id === 'html' && kind === 'document') || (f.id === 'word' && kind === 'document') || f.id === 'md' || (f.id === 'pdf' && kind === 'document');
    if (docLike) {
      inc.push(notesChk, hiddenChk, numChk);
      if (f.id === 'html') inc.push(chk(t('xd.toc'), st.toc, (v) => { st.toc = v; }, 'xd-toc'));
      if (f.id === 'word') inc.push(chk(t('xd.toc'), st.wordToc, (v) => { st.wordToc = v; }, 'xd-toc'), chk(t('xd.pageBreaks'), st.pageBreaks, (v) => { st.pageBreaks = v; }, 'xd-pagebreaks'));
      if (f.id === 'md') inc.push(chk(t('xd.frontMatter'), st.frontMatter, (v) => { st.frontMatter = v; }, 'xd-frontmatter'));
      add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, ...inc), { top: true }));
      add(frow(t('xd.content'), segBtns([{ value: 'text', label: t('xd.cText'), tip: t('xd.cTextTip'), icon: 'xdDocument' }, { value: 'slides', label: t('xd.cSlides'), tip: t('xd.cSlidesTip'), icon: 'xdSlides' }], st.content, (v) => { st.content = v; }, 'xd-content')));
      if (f.id === 'html' || f.id === 'md') {
        add(frow(t('xd.pictures'), segBtns([{ value: 'embed', label: t('xd.pEmbed'), tip: t('xd.pEmbedTip'), icon: 'xdEmbed' }, { value: 'files', label: t('xd.pFiles'), tip: t('xd.pFilesTip'), icon: 'xdImages' }], st.images, (v) => { st.images = v; render(); }, 'xd-images')));
        if (f.id === 'md' && st.images === 'embed') add(frow(t('xd.embedStyle'), segBtns([{ value: 'reference', label: t('xd.eReference'), tip: t('xd.eReferenceTip'), icon: 'xdRefEnd' }, { value: 'inline', label: t('xd.eInline'), tip: t('xd.eInlineTip'), icon: 'xdInline' }], st.embedStyle, (v) => { st.embedStyle = v; }, 'xd-embedstyle')));
        add(frow(t('xd.imgFormat'), segBtns(['png', 'jpeg', 'svg'].map((v) => ({ value: v, label: v.toUpperCase(), icon: FMT_ICON(v) })), st.imgFormat, (v) => { st.imgFormat = v; }, 'xd-imgformat')));
      }
      add(frow(t('xd.maxWidth'), (() => { const s = select([0, 640, 960, 1280, 1920].map((v) => ({ value: String(v), label: v ? `${v} px` : '—' })), String(st.maxWidth), (v) => { st.maxWidth = Number(v); }); s.dataset.testid = 'xd-maxwidth'; return s; })(), { tip: t('xd.maxWidthTip') }));
      add(frow(t('xd.resolution'), (() => { const s = select([1, 1.5, 2, 3].map((v) => ({ value: String(v), label: `${v}×` })), String(st.scale), (v) => { st.scale = Number(v); }); s.dataset.testid = 'xd-scale'; return s; })(), { tip: t('xd.resolutionTip') }));
      if (f.id === 'word' || f.id === 'pdf') pageRows(add);
      if (f.id === 'pdf' && P.isDesktop) add(frow('', chk(t('xd.textPdf'), st.textPdf, (v) => { st.textPdf = v; }, 'xd-textpdf', t('xd.textPdfTip'))));
    } else if (f.id === 'html') {
      add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, hiddenChk), { top: true }));
      add(frow(t('xd.resolution'), select([1, 1.5, 2].map((v) => ({ value: String(v), label: `${v}× (${Math.round(doc.size.w * v)}×${Math.round(doc.size.h * v)})` })), String(Math.min(2, st.scale)), (v) => { st.scale = Number(v); }), { tip: t('xd.resolutionTip') }));
    } else if (f.id === 'word') {
      add(frow(t('xd.layout'), segBtns(HANDOUT_LAYOUTS.map((id) => ({ value: id, label: t(`xho.${id}`), icon: { notesNext: 'hoNotesNext', blankNext: 'hoBlankNext', notesBelow: 'hoNotesBelow', blankBelow: 'hoBlankBelow', outline: 'hoOutline' }[id] })), st.handoutLayout, (v) => { st.handoutLayout = v; }, 'xd-holayout'), { top: true }));
      add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, hiddenChk, chk(t('xd.pasteLink'), st.handoutLink, (v) => { st.handoutLink = v; }, 'xd-holink', t('xd.pasteLinkTip'))), { top: true }));
    } else if (f.id === 'pdf') {
      if (kind === 'slides') {
        add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, hiddenChk, chk(t('df.pdf.comments'), st.pdf.comments, (v) => { st.pdf.comments = v; }, 'xd-pdf-comments'), chk(t('df.pdf.ink'), st.pdf.ink, (v) => { st.pdf.ink = v; }, 'xd-pdf-ink'), chk(t('df.pdf.tags'), st.pdf.tags, (v) => { st.pdf.tags = v; }, 'xd-pdf-tags'), chk(t('df.pdf.pdfa'), st.pdf.pdfa, (v) => { st.pdf.pdfa = v; }, 'xd-pdf-pdfa')), { top: true }));
        add(frow(t('df.pdf.bookmarks'), segBtns([{ value: 'none', label: t('df.pdf.bmNone'), icon: 'xdBmNone' }, { value: 'slides', label: t('df.pdf.bmSlides'), icon: 'xdBmSlides' }, { value: 'sections', label: t('df.pdf.bmSections'), icon: 'xdBmSections' }], st.pdf.bookmarks, (v) => { st.pdf.bookmarks = v; }, 'xd-pdf-bm')));
        add(frow(t('df.pdf.quality'), segBtns([{ value: 'standard', label: t('df.pdf.qStd'), icon: 'xdQStd' }, { value: 'min', label: t('df.pdf.qMin'), icon: 'xdQMin' }], st.pdf.quality, (v) => { st.pdf.quality = v; }, 'xd-pdf-q')));
      } else {
        add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, hiddenChk), { top: true }));
        if (kind === 'handouts') add(frow(t('xd.perPage'), segBtns([1, 2, 3, 4, 6, 9].map((n) => ({ value: n, label: String(n), icon: `xdPer${n}` })), st.perPage, (v) => { st.perPage = v; }, 'xd-perpage')));
        pageRows(add);
        if (P.isDesktop) add(frow('', chk(t('xd.textPdf'), st.textPdf, (v) => { st.textPdf = v; }, 'xd-textpdf', t('xd.textPdfTip'))));
      }
    } else if (f.id === 'images') {
      add(frow(t('xd.imgFormat'), segBtns(IMG_TYPES.map((v) => ({ value: v, label: v.toUpperCase(), icon: FMT_ICON(v) })), st.imgType, (v) => { st.imgType = v; render(); }, 'xd-imgtype')));
      add(frow(t('xd.include'), h('div', { class: 'xd-checks' }, hiddenChk), { top: true }));
      if (!['svg', 'emf'].includes(st.imgType)) add(frow(t('xd.resolution'), select([0.5, 1, 1.5, 2, 3].map((v) => ({ value: String(v), label: `${v}× (${Math.round(doc.size.w * v)}×${Math.round(doc.size.h * v)})` })), String(st.scale), (v) => { st.scale = Number(v); }), { tip: t('xd.resolutionTip') }));
      if (st.imgType === 'jpeg') add(frow(t('xd.quality'), select([60, 75, 90, 100].map((v) => ({ value: String(v), label: `${v}%` })), String(st.quality), (v) => { st.quality = Number(v); })));
    }
    validate();
  }
  function pageRows(add) {
    add(frow(t('xd.paper'), select([['a4', 'A4'], ['letter', 'Letter'], ['a5', 'A5'], ['legal', 'Legal']].map(([v, l]) => ({ value: v, label: l })), st.paper, (v) => { st.paper = v; })));
    add(frow(t('xd.orient'), segBtns([{ value: 'portrait', label: t('xd.portrait'), icon: 'xdPortrait' }, { value: 'landscape', label: t('xd.landscape'), icon: 'xdLandscape' }], st.orient, (v) => { st.orient = v; }, 'xd-orient')));
    add(frow(t('xd.margins'), segBtns([{ value: 'normal', label: t('xd.mNormal'), icon: 'xdMarginNormal' }, { value: 'narrow', label: t('xd.mNarrow'), icon: 'xdMarginNarrow' }, { value: 'wide', label: t('xd.mWide'), icon: 'xdMarginWide' }], st.margins, (v) => { st.margins = v; }, 'xd-margins')));
  }

  render();
  if (st.range === 'custom') buildPicker();
  ctx = openDialog({ id: 'export-doc', title: t('xd.title'), icon: 'xdExport', size: 'l', body: wrap, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('xd.export'), primary: true, icon: 'xdExport', id: 'xd-ok', action: () => {
      if (!validate()) return false;
      remember(st);
      const job = structuredClone({ ...st });
      setTimeout(() => runExport(job), 30);
      return job;
    } },
  ] });
  validate();
  return ctx;
}

// ───────────── running ─────────────

const stemOf = (p) => String(p || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');
const sepOf = (p) => (String(p).includes('\\') ? '\\' : '/');
const labels = () => ({ notes: t('xd.notesLabel'), contents: t('xd.contents'), slide: t('xd.slide') });

/** Writes a main file plus its picture folder (desktop) or one .zip with both (web). */
async function writeWithFolder(target, mainName, mainBytes, mainMime, files) {
  if (P.isDesktop && typeof target === 'string') {
    await P.writeFile(target, mainBytes, mainMime);
    const dir = dirOf(target), sep = sepOf(target);
    for (const f of files) await P.writeFile(`${dir}${sep}${f.name.split('/').join(sep)}`, f.data, f.mime);
    return target;
  }
  if (!files.length) return P.writeFile(target, mainBytes, mainMime);
  return P.writeFile({ download: `${stemOf(mainName)}.zip` }, zipStore([{ name: mainName, data: mainBytes }, ...files.map((f) => ({ name: f.name, data: f.data }))]), 'application/zip');
}

/** Runs an export described by a dialog state (see DEFAULTS). Returns what was written, or null. */
export async function runExport(st) {
  const d = store.doc;
  if (!d) return null;
  const { slides, errors } = stateSlides(st, d);
  if (errors.length || !slides.length) { toast(t('xd.emptyRange'), { kind: 'warn' }); return null; }
  const kind = st.kinds?.[st.format] || 'document';
  const stem = safeName(d.title || stemOf(store.filePath), safeName(t('untitled')));
  // delegated formats
  if (st.format === 'word' && kind === 'handouts') { const target = await savePath(`${stem}.docx`, [{ name: 'DOCX', extensions: ['docx'] }]); if (!target) return null; return (await import('../extras/extrasExport.js')).exportHandouts({ layout: st.handoutLayout, link: st.handoutLink, slides, target }); }
  if (st.format === 'images') return exportPictures(st, slides, stem);
  if (st.format === 'html' && kind === 'player') return exportPlayer(st, slides, stem);
  if (st.format === 'pdf' && kind !== 'document') return exportPdfKind(st, kind, slides, stem);

  const ext = st.format === 'html' ? 'html' : st.format === 'word' ? 'docx' : st.format === 'md' ? 'md' : 'pdf';
  const filters = { html: P.FILTERS.html, docx: [{ name: 'DOCX', extensions: ['docx'] }], md: [{ name: 'Markdown', extensions: ['md'] }], pdf: P.FILTERS.pdf }[ext];
  const desktopPdfWindow = ext === 'pdf' && P.isDesktop && st.textPdf !== false;
  let target = desktopPdfWindow ? null : await savePath(`${stem}.${ext}`, filters);
  if (!target && !desktopPdfWindow) return null;
  const chosenStem = typeof target === 'string' ? stemOf(target) : stem;
  const pg = progressBox(t('xd.making'));
  try {
    const deck = deckContent(d, slides, { notes: st.notes !== false, labels: labels() });
    const slidesOnly = st.content === 'slides';
    const pics = picturesOf(deck, { slidesOnly });
    const { fillPictures } = await import('./pictures.js');
    await fillPictures(pics, { doc: d, getMedia, format: ext === 'html' || ext === 'md' ? st.imgFormat : 'png', raster: ext === 'docx' || ext === 'pdf', scale: st.scale, maxWidth: st.maxWidth, quality: 0.9, signal: pg.signal, onProgress: (i, n) => pg.set(n ? (0.85 * i) / n : 0, t('xd.stepPictures', { n: Math.min(n, i + 1), total: n })) });
    if (pg.signal.aborted) return null;
    pg.set(0.9, t('xd.writing'));
    const lang = getLang();
    let written;
    if (ext === 'md') {
      const { buildMarkdown } = await import('./markdown.js');
      const folder = `${chosenStem}_images`;
      const r = buildMarkdown(deck, { images: st.images, slidesOnly, embedStyle: st.embedStyle, folder, notes: st.notes, slideNumbers: st.slideNumbers, frontMatter: st.frontMatter, labels: labels() });
      written = await writeWithFolder(target, `${chosenStem}.md`, enc.encode(r.text), 'text/markdown', r.files);
    } else if (ext === 'html') {
      const { buildHtmlDocument } = await import('./htmldoc.js');
      const folder = `${chosenStem}_files`;
      const r = buildHtmlDocument(deck, { images: st.images, slidesOnly, folder, notes: st.notes, slideNumbers: st.slideNumbers, toc: st.toc, lang, labels: labels() });
      written = await writeWithFolder(target, `${chosenStem}.html`, enc.encode(r.html), 'text/html', r.files);
    } else if (ext === 'docx') {
      const { buildDocx } = await import('./docx.js');
      const bytes = buildDocx(deck, { notes: st.notes, toc: st.wordToc, paper: st.paper, orient: st.orient, margins: st.margins, slideNumbers: st.slideNumbers, pageBreaks: st.pageBreaks, slidesOnly, lang, labels: labels() });
      written = await P.writeFile(target, bytes, MIME_DOCX);
    } else {
      const { buildHtmlDocument } = await import('./htmldoc.js');
      const frag = buildHtmlDocument(deck, { images: 'embed', slidesOnly, notes: st.notes, slideNumbers: st.slideNumbers, fragment: true, lang, labels: labels() }).html;
      if (desktopPdfWindow) {
        pg.close();
        const { openDocPrint } = await import('../io/docPrint.js');
        await openDocPrint(d.title || t('untitled'), frag, '', { pdf: true });
        return { printWindow: true };
      }
      const bytes = await documentPdf(d.title || t('untitled'), frag, st, (i, n) => pg.set(0.9 + (0.1 * i) / Math.max(1, n), t('xd.stepPages', { n: i + 1, total: n })));
      written = await P.writeFile(target, bytes, 'application/pdf');
    }
    pg.set(1, '');
    toast(t('xd.done', { path: typeof written === 'string' ? written : target?.download || '' }), { kind: 'ok' });
    return { target: written, slides: slides.length };
  } catch (e) {
    if (e?.name !== 'AbortError') alertBox(String(e.message || e), { kind: 'error' });
    return null;
  } finally { pg.close(); }
}

const marginPreset = (m) => (m === 'narrow' ? 'narrow' : m === 'wide' ? 'wide' : 'normal');

/** The document layout as PDF pages (pictures of the printed pages; web, or the desktop without the print window). */
async function documentPdf(title, frag, st, onPage) {
  const S = await import('../io/printSetup.js');
  const { docSource } = await import('../io/printDoc.js');
  const { sheetToJpeg, pdfFromJpegPages } = await import('../io/printPdf.js');
  const job = S.normalizeSetup({ ...S.DEFAULT_SETUP, paper: st.paper, orient: st.orient, margin: marginPreset(st.margins), hfScope: 'all', header: title, hfDate: false, pageNum: true, pageNumPos: 'bc', scaleMode: 'percent', scale: 100, what: 'slides' });
  const src = docSource(title, frag);
  const opt = { now: new Date(), lang: getLang() };
  await src.layout(job, document, opt);
  const b = src.build(job, document, opt);
  const pages = [];
  for (let i = 0; i < b.sheets.length; i++) { onPage(i, b.sheets.length); b.sheets[i].style.transform = 'none'; pages.push(await sheetToJpeg(b.sheets[i], b.sheet, 150)); }
  return pdfFromJpegPages(pages, { title });
}

async function exportPdfKind(st, kind, slides, stem) {
  if (kind !== 'slides' && P.isDesktop && st.textPdf !== false) {
    const { openPrint } = await import('../io/printing.js');
    const nums = slides.map((s) => store.doc.slides.indexOf(s) + 1);
    await openPrint({ pdf: true, preset: { what: kind, perPage: st.perPage, orient: st.orient, paper: st.paper, margin: marginPreset(st.margins), range: 'custom', rangeText: rangeText(nums), hidden: true } });
    return { printWindow: true, slides: slides.length };
  }
  const target = await savePath(`${stem}.pdf`, P.FILTERS.pdf);
  if (!target) return null;
  const pg = progressBox(t('xd.making'));
  try {
    let bytes;
    if (kind === 'slides') {
      const { pdfBytes } = await import('../designfile/exportsMore.js');
      bytes = await pdfBytes({ ...st.pdf, slides, hidden: true }, (k, i) => pg.set(k, t('xd.stepPages', { n: i + 1, total: slides.length })));
    } else {
      const S = await import('../io/printSetup.js');
      const { buildSheets } = await import('../io/printPages.js');
      const { sheetToJpeg, pdfFromJpegPages, mediaDataUrl } = await import('../io/printPdf.js');
      const setup = S.normalizeSetup({ ...S.DEFAULT_SETUP, what: kind, perPage: st.perPage, orient: st.orient, paper: st.paper, margin: marginPreset(st.margins), hidden: true });
      const b = buildSheets(store.doc, setup, slides, { document, mediaUrl: (id) => mediaDataUrl(getMedia(id)), lang: getLang(), title: store.doc.title || t('untitled'), now: new Date(), labels: { comments: t('ps.commentsTitle'), slide: t('ps.slide') } });
      const pages = [];
      for (let i = 0; i < b.sheets.length; i++) {
        if (pg.signal.aborted) return null;
        pg.set(i / b.sheets.length, t('xd.stepPages', { n: i + 1, total: b.sheets.length }));
        b.sheets[i].style.transform = 'none';
        pages.push(await sheetToJpeg(b.sheets[i], b.sheet, 150));
      }
      bytes = pdfFromJpegPages(pages, { title: store.doc.title || '' });
    }
    const written = await P.writeFile(target, bytes, 'application/pdf');
    toast(t('xd.done', { path: typeof written === 'string' ? written : target.download }), { kind: 'ok' });
    return { target: written, slides: slides.length };
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

async function exportPlayer(st, slides, stem) {
  const target = await savePath(`${stem}.html`, P.FILTERS.html);
  if (!target) return null;
  const d = store.doc;
  const pg = progressBox(t('xd.making'));
  try {
    const { slideToPng } = await import('../io/rasterize.js');
    const { playerHtml } = await import('../io/exporters.js');
    const { slideNotesHtml } = await import('../textmore/notesRender.js');
    const { bytesToBase64 } = await import('../core/util.js');
    const out = [];
    for (let i = 0; i < slides.length; i++) {
      if (pg.signal.aborted) return null;
      pg.set(i / slides.length, t('xd.stepPages', { n: i + 1, total: slides.length }));
      const s = slides[i];
      const jpg = await slideToPng(s, d, getMedia, Math.round(d.size.w * (st.scale || 1.5)), 'image/jpeg', 0.9);
      out.push({ img: `data:image/jpeg;base64,${bytesToBase64(jpg)}`, notes: s.notes || '', nh: slideNotesHtml(s, { theme: d.theme }), fx: s.transition?.effect || 'none', after: s.transition?.advance?.after ?? null });
    }
    const written = await P.writeFile(target, enc.encode(playerHtml(d.title || t('untitled'), d.size, out)), 'text/html');
    toast(t('xd.done', { path: typeof written === 'string' ? written : target.download }), { kind: 'ok' });
    return { target: written, slides: slides.length };
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

async function exportPictures(st, slides, stem) {
  const d = store.doc;
  const fmt = st.imgType || 'png';
  const ext = fmt === 'jpeg' ? 'jpg' : fmt === 'tiff' ? 'tif' : fmt;
  const mime = { png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml', gif: 'image/gif', tiff: 'image/tiff', bmp: 'image/bmp', emf: 'image/emf' }[fmt];
  let dir = null, single = null;
  if (P.isDesktop) {
    if (slides.length > 1) { dir = await folderPath(); if (!dir) return null; }
    else { single = await savePath(`${stem}-${String(d.slides.indexOf(slides[0]) + 1).padStart(2, '0')}.${ext}`, [{ name: fmt.toUpperCase(), extensions: [ext] }]); if (!single) return null; }
  }
  const pg = progressBox(t('xd.making'));
  try {
    const out = [];
    for (let i = 0; i < slides.length; i++) {
      if (pg.signal.aborted) return null;
      pg.set(i / slides.length, t('xd.stepPages', { n: i + 1, total: slides.length }));
      const s = slides[i];
      let bytes;
      if (fmt === 'png' || fmt === 'jpeg') bytes = await (await import('../io/rasterize.js')).slideToPng(s, d, getMedia, Math.round(d.size.w * (st.scale || 1)), mime, (st.quality || 90) / 100);
      else bytes = await (await import('../designfile/exportsMore.js')).slideImageBytes(s, fmt, st.scale || 1);
      const name = `${stem}-${String(d.slides.indexOf(s) + 1).padStart(2, '0')}.${ext}`;
      if (dir) await P.writeFile(P.joinPath(dir, name), bytes, mime);
      else if (single) await P.writeFile(single, bytes, mime);
      else out.push({ name, data: bytes });
    }
    let written = dir || single;
    if (!P.isDesktop) written = out.length === 1 ? await P.writeFile({ download: out[0].name }, out[0].data, mime) : await P.writeFile({ download: `${stem}-${ext}.zip` }, zipStore(out), 'application/zip');
    toast(t('xd.done', { path: written }), { kind: 'ok' });
    return { target: written, slides: slides.length };
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}
