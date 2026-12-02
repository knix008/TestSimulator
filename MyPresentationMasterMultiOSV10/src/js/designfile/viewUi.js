// package designfile — the View tab: Color / Grayscale / Black and White (with each object's
// grayscale setting), Grid and Guides, Zoom, New Window (a synchronised read-only mirror window),
// Arrange All / Cascade, the Notes Page view.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, bytesToBase64, debounce } from '../core/util.js';
import { walkElements, findElement } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, select, numField, check, seg, ibtn } from '../editor/controls.js';
import { renderSlide } from '../render/render.js';
import * as P from '../io/platform.js';
import { BW_MODES } from './grayscale.js';
import { usedMedia } from '../io/document.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const $ = (id) => document.getElementById(id);

// ── colour views ──
export function setColorMode(mode) {
  store.colorMode = mode === 'color' ? null : mode;
  document.body.dataset.colorMode = mode;
  renderColorBar();
  store.emit('slide');
  store.emit('refit');
}
export const colorMode = () => store.colorMode || 'color';
export const bwLabel = (m) => t(`df.bw.${m}`);
/** Grayscale setting of the selection (one value or '' when mixed). */
function selMode() { const s = store.selected(); const v = [...new Set(s.map((e) => e.bwMode || 'auto'))]; return v.length === 1 ? v[0] : ''; }
export function setBwMode(mode, ids = store.selection) {
  if (!ids.length) return;
  store.change(t('df.bwSetting'), (d) => {
    const s = d.slides.find((x) => x.id === store.slideId) || store.slide;
    for (const id of ids) { const f = findElement(s, id); if (f) { if (mode === 'auto') delete f.el.bwMode; else f.el.bwMode = mode; } }
  });
}
export function bwModeItems() {
  const cur = selMode();
  return BW_MODES.map((m) => ({ label: bwLabel(m), icon: icon(`dfBw_${m}`), checked: cur === m, disabled: !store.selection.length, action: () => setBwMode(m) }));
}
export function renderColorBar() {
  let bar = $('df-color-bar');
  if (!bar) {
    bar = h('div', { id: 'df-color-bar', class: 'df-color-bar', role: 'toolbar' });
    const ref = $('master-bar') || $('editor-area');
    ref?.parentNode?.insertBefore(bar, ref.nextSibling);
  }
  const mode = colorMode();
  bar.hidden = mode === 'color';
  if (bar.hidden) { bar.innerHTML = ''; return; }
  bar.innerHTML = '';
  const title = h('span', { class: 'df-cb-title' });
  title.innerHTML = `${icon(mode === 'gray' ? 'dfGrayscale' : 'dfBlackWhite')}<b>${escapeHtml(t(mode === 'gray' ? 'cmd.dfGrayscale' : 'cmd.dfBlackWhite'))}</b>`;
  bar.appendChild(title);
  const grid = h('div', { class: 'df-cb-modes' });
  for (const m of BW_MODES) {
    const b = h('button', { type: 'button', class: `ibtn df-bw-btn${selMode() === m ? ' active' : ''}`, 'data-bw': m, title: bwLabel(m) });
    b.innerHTML = `${icon(`dfBw_${m}`)}<span>${escapeHtml(bwLabel(m))}</span>`;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { setBwMode(m); renderColorBar(); });
    grid.appendChild(b);
  }
  bar.appendChild(grid);
  const back = h('button', { type: 'button', class: 'ibtn primary df-cb-back' });
  back.innerHTML = `${icon('dfColorView')}<span>${escapeHtml(t('df.backToColor'))}</span>`;
  back.addEventListener('click', () => setColorMode('color'));
  bar.appendChild(back);
}

// ── Grid and Guides ──
const UNITS = { cm: 96 / 2.54, in: 96, px: 1 };
export function gridGuidesDialog() {
  const st = {
    snap: !!settings.get('snap'), snapObjects: settings.get('snapObjects') ?? true, showGrid: !!settings.get('showGrid'), showGuides: !!settings.get('showGuides'),
    smartGuides: settings.get('smartGuides') !== false, gridSize: settings.get('gridSize') || 20, unit: settings.get('dfSizeUnit') || (getLang() === 'ko' ? 'cm' : 'in'),
    guideColor: settings.get('guideColor') || '#e11d48', lockGuides: !!settings.get('lockGuides'),
  };
  const conv = (px) => Math.round((px / UNITS[st.unit]) * 1000) / 1000;
  const size = numField(conv(st.gridSize), { min: 0.01, max: 1000, step: 0.05, decimals: 3, onChange: (v) => { st.gridSize = Math.max(2, Math.round(v * UNITS[st.unit] * 100) / 100); } });
  size.classList.add('df-grid-size');
  const unit = seg([{ value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }, { value: 'px', label: 'px' }], st.unit, (v) => { st.unit = v; size.input.value = conv(st.gridSize); });
  const color = h('input', { type: 'color', value: st.guideColor, class: 'df-guide-color' });
  color.addEventListener('input', () => { st.guideColor = color.value; });
  const c = (key, label) => { const x = check(label, st[key], (v) => { st[key] = v; }); x.dataset.key = key; x.classList.add('df-gg'); return x; };
  const body = form(
    h('div', { class: 'dlg-section-title', text: t('df.snapTo') }),
    frow('', c('snap', t('df.snapGrid'))), frow('', c('snapObjects', t('df.snapObjects'))),
    h('div', { class: 'dlg-section-title', text: t('df.gridSettings') }),
    frow(t('df.spacing'), size), frow(t('df.units'), unit), frow('', c('showGrid', t('df.displayGrid'))),
    h('div', { class: 'dlg-section-title', text: t('df.guideSettings') }),
    frow('', c('showGuides', t('df.displayGuides'))), frow('', c('smartGuides', t('df.displaySmart'))),
    frow(t('df.guideColor'), color), frow('', c('lockGuides', t('df.lockGuides'))),
  );
  return openDialog({ id: 'df-gridguides', title: t('cmd.dfGridGuides'), icon: 'grid', size: 'm', body, buttons: [
    { label: t('df.setDefault'), left: true, icon: 'pin', action: () => { applyGrid(st); toast(t('df.savedDefault'), { kind: 'ok' }); return false; } },
    { label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => { applyGrid(st); return true; } }] }).result;
}
export function applyGrid(st) {
  for (const k of ['snap', 'snapObjects', 'showGrid', 'showGuides', 'smartGuides', 'gridSize', 'guideColor', 'lockGuides']) if (settings.get(k) !== st[k]) settings.set(k, st[k]);
  document.documentElement.style.setProperty('--df-guide-color', st.guideColor);
}

// ── Zoom ──
export const ZOOM_PRESETS = [400, 300, 200, 150, 100, 66, 50, 33];
export async function zoomDialog() {
  const { canvas } = await import('../editor/canvas.js');
  const st = { pct: Math.round(canvas.zoom * 100), fit: false };
  const pct = numField(st.pct, { min: 5, max: 400, unit: '%', onChange: (v) => { st.pct = v; st.fit = false; sync(); } });
  pct.classList.add('df-zoom-pct');
  const list = h('div', { class: 'df-zoom-list' });
  const sync = () => { for (const r of list.querySelectorAll('input')) r.checked = st.fit ? r.value === 'fit' : Number(r.value) === st.pct; };
  for (const v of ['fit', ...ZOOM_PRESETS]) {
    const r = h('input', { type: 'radio', name: 'df-zoom', value: String(v) });
    r.addEventListener('change', () => { if (v === 'fit') st.fit = true; else { st.fit = false; st.pct = v; pct.input.value = v; } });
    list.appendChild(h('label', { class: 'df-zoom-opt' }, r, h('span', { text: v === 'fit' ? t('cmd.zoomFit') : `${v}%` })));
  }
  sync();
  return openDialog({ id: 'df-zoom', title: t('cmd.dfZoomDialog'), icon: 'zoomIn', size: 's', body: form(list, frow(t('df.percent'), pct)), buttons: [
    { label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => { if (st.fit) canvas.fit(); else { canvas.fitMode = false; canvas.setZoom(st.pct / 100); } return true; } }] }).result;
}

// ── New Window: a mirror of the document (read-only, follows the edits) ──
const mirrors = [];   // web: window handles
let mirrorWired = false;
function mirrorPayload() {
  const d = store.doc;
  const media = [];
  for (const id of usedMedia(d)) { const m = store.media.get(id); if (m) media.push({ id, mime: m.mime, b64: bytesToBase64(m.data) }); }
  return { doc: d, media, slide: store.slideIndex, lang: getLang(), theme: (settings.get('uiTheme') === 'system' ? document.documentElement.getAttribute('data-theme') : settings.get('uiTheme')), title: d.title || t('untitled') };
}
let sentMedia = new Set();
function wireMirror() {
  if (mirrorWired) return;
  mirrorWired = true;
  P.listenEvent('df-mirror-hello', () => { if (store.doc) { const p = mirrorPayload(); sentMedia = new Set(p.media.map((m) => m.id)); P.emitEvent('df-mirror-load', p); } });
  P.listenEvent('df-mirror-goto', (i) => { const s = store.doc?.slides[i]; if (s) store.goto(s.id); });
  const push = debounce(() => {
    if (!store.doc) return;
    const media = [];
    for (const id of usedMedia(store.doc)) if (!sentMedia.has(id)) { const m = store.media.get(id); if (m) { media.push({ id, mime: m.mime, b64: bytesToBase64(m.data) }); sentMedia.add(id); } }
    P.emitEvent('df-mirror-doc', { doc: store.doc, media, slide: store.slideIndex, title: store.doc.title || t('untitled') });
  }, 250);
  store.on('change', push);
  store.on('doc', push);
  store.on('slide', () => { if (store.doc) P.emitEvent('df-mirror-slide', { slide: store.slideIndex }); });
}
export async function newWindow() {
  // package limits: a full editing window on the same document (shared undo, live sync); the
  // read-only mirror below stays for openMirrorWindow()
  return (await import('../limits/editWindow.js')).openEditWindow();
}
export async function openMirrorWindow() {
  wireMirror();
  if (P.isDesktop) {
    try { await P.invoke('df_mirror_open', { title: `${store.doc?.title || t('untitled')} : ${mirrors.length + 2}` }); mirrors.push('desktop'); return true; } catch (e) { toast(String(e.message || e), { kind: 'error' }); return false; }
  }
  const w = window.open(`mirror.html?n=${mirrors.length + 2}`, `msm-mirror-${Date.now()}`, 'width=960,height=640');
  if (!w) { toast(t('df.popupBlocked'), { kind: 'warn' }); return false; }
  mirrors.push(w);
  return true;
}
export const mirrorCount = () => mirrors.filter((w) => w === 'desktop' || !w.closed).length;
export async function arrangeWindows(mode = 'all') {
  if (P.isDesktop) { try { await P.invoke('df_windows_arrange', { mode }); } catch (e) { toast(String(e.message || e), { kind: 'error' }); } return; }
  const open = [...mirrors.filter((w) => w !== 'desktop' && !w.closed), ...(await import('../limits/editWindow.js')).editWindows()];   // package limits: editing windows too
  if (!open.length) { toast(t('df.noWindows')); return; }
  const W = screen.availWidth, H = screen.availHeight, X = screen.availLeft || 0, Y = screen.availTop || 0;
  open.forEach((w, i) => {
    try {
      if (mode === 'cascade') { w.moveTo(X + 40 + i * 36, Y + 40 + i * 36); w.resizeTo(Math.round(W * 0.6), Math.round(H * 0.6)); }
      else { const n = open.length; const cw = Math.floor(W / 2 / Math.ceil(n / 2)); w.moveTo(X + W / 2 + (i % Math.ceil(n / 2)) * cw, Y + (i >= Math.ceil(n / 2) ? H / 2 : 0)); w.resizeTo(cw, n > 1 ? Math.floor(H / 2) : H); }
    } catch { /* */ }
  });
}

// ── Notes Page view: the page of the notes master, the slide picture, the notes text, zoom, paging ──
let npZoom = 'fit';
export function renderNotesPageView() {
  const host = $('notes-page-view');
  const s = store.slide;
  if (!host || !s) return;
  const d = store.doc;
  host.innerHTML = '';
  host.classList.add('df-np');
  const pm = d.notesMaster;
  const size = pm?.size || { w: 720, h: 960 };
  const avail = Math.max(200, host.clientWidth - 48), availH = Math.max(200, host.clientHeight - 70);
  const k = npZoom === 'fit' ? Math.min(avail / size.w, availH / size.h) : npZoom === 'width' ? avail / size.w : npZoom / 100;
  // tool row: prev / next, page n of m, zoom
  const idx = store.slideIndex, n = d.slides.length;
  const go = (i) => { const x = d.slides[i]; if (x) store.goto(x.id); };
  const zoomSel = select([{ value: 'fit', label: t('df.fitPage') }, { value: 'width', label: t('df.fitWidth') }, ...[50, 75, 100, 125, 150, 200].map((v) => ({ value: String(v), label: `${v}%` }))], String(npZoom), (v) => { npZoom = v === 'fit' || v === 'width' ? v : Number(v); renderNotesPageView(); });
  zoomSel.classList.add('df-np-zoom');
  const bar = h('div', { class: 'df-np-bar' }, ibtn('chevronLeft', t('show.prev'), () => go(idx - 1), { cls: 'df-np-prev' }), h('span', { class: 'df-np-count', text: t('df.pageOf', { n: idx + 1, total: n }) }), ibtn('chevronRight', t('show.next'), () => go(idx + 1), { cls: 'df-np-next' }), h('span', { class: 'df-np-sp' }), zoomSel);
  const page = h('div', { class: 'df-np-page np-page', style: `width:${size.w * k}px;height:${size.h * k}px` });
  const inner = h('div', { class: 'df-np-inner', style: `position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;transform:scale(${k});transform-origin:0 0;background:#fff` });
  page.appendChild(inner);
  import('../io/printMasters.js').then(({ notesLayout, drawMasterPage }) => {
    import('../io/printSetup.js').then(({ PX_PER_MM }) => {
      const box = { x: 0, y: 0, w: size.w / PX_PER_MM, h: size.h / PX_PER_MM };
      try { drawMasterPage(document, d, 'notes', inner, box, { number: idx + (d.settings.firstSlideNum || 1), lang: getLang(), mediaUrl: (id) => store.mediaUrl(id) }); } catch (e) { console.warn('notes master', e); }
      const lay = notesLayout(d, box, 12);
      const R = (r) => ({ x: r.x * PX_PER_MM, y: r.y * PX_PER_MM, w: r.w * PX_PER_MM, h: r.h * PX_PER_MM });
      const sr = R(lay.slide || { x: box.w * 0.12, y: box.h * 0.08, w: box.w * 0.76, h: box.h * 0.38 });
      const ks = Math.min(sr.w / d.size.w, sr.h / d.size.h);
      const sl = renderSlide(s, d, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id), lang: getLang(), colorMode: store.colorMode });
      const frame = h('div', { class: 'df-np-slide', style: `position:absolute;left:${sr.x + (sr.w - d.size.w * ks) / 2}px;top:${sr.y + (sr.h - d.size.h * ks) / 2}px;width:${d.size.w * ks}px;height:${d.size.h * ks}px;overflow:hidden;outline:1px solid #888` });
      sl.style.transformOrigin = '0 0'; sl.style.transform = `scale(${ks})`;
      frame.appendChild(sl);
      inner.appendChild(frame);
      const br = R(lay.body || { x: box.w * 0.12, y: box.h * 0.5, w: box.w * 0.76, h: box.h * 0.4 });
      const f = lay.font || { family: 'sans-serif', size: 12, color: '#000' };
      const notes = h('div', { class: 'df-np-notes np-notes', contenteditable: 'true', spellcheck: 'true', style: `position:absolute;left:${br.x}px;top:${br.y}px;width:${br.w}px;height:${br.h}px;overflow:auto;font-family:${f.family};font-size:${f.size}pt;color:${f.color};white-space:pre-wrap;outline:1px dashed #b8c2cf;padding:4px 6px;box-sizing:border-box` });
      // package textmore: the notes box is the rich notes editor (formatting bar, bullets, links)
      notes.removeAttribute('contenteditable');
      import('../textmore/notesUi.js').then((m) => m.mountNotesPage(notes, s.id));
      inner.appendChild(notes);
    });
  });
  const wrap = h('div', { class: 'df-np-scroll' }, page);
  wrap.addEventListener('wheel', (e) => {
    if (e.ctrlKey) { e.preventDefault(); npZoom = Math.max(25, Math.min(300, Math.round((typeof npZoom === 'number' ? npZoom : k * 100) * (e.deltaY < 0 ? 1.1 : 0.9)))); renderNotesPageView(); return; }
    if (wrap.scrollHeight <= wrap.clientHeight + 2) { if (e.deltaY > 0 && idx < n - 1) go(idx + 1); else if (e.deltaY < 0 && idx > 0) go(idx - 1); }
  }, { passive: false });
  host.append(bar, wrap);
}
export const notesZoom = () => npZoom;
export function setNotesZoom(z) { npZoom = z; if (store.view === 'notes') renderNotesPageView(); }
void walkElements;
