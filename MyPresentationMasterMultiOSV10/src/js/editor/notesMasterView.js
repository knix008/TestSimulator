// Notes Master and Handout Master views (package master): the page with its placeholders (header,
// date, slide image, notes body, footer, page number), which can be moved / resized with the mouse,
// turned on and off; page orientation, slides per handout page, notes text style and background.
// The print window draws notes pages and handouts from these masters (io/printMasters.js).
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { deepClone } from '../core/util.js';
import { resolveColor, resolveFont } from '../core/model.js';
import { defaultNotesMaster, defaultHandoutMaster, setPageOrientation, fieldText } from '../core/masters.js';
import { renderSlide, renderScaled } from '../render/render.js';
import { handoutGrid, gridCells } from '../io/printSetup.js';
import { icon } from './uiIcons.js';
import { h, select, numField, check, seg, colorButton, fontSelect } from './controls.js';

const $ = (id) => document.getElementById(id);
const KINDS = {
  notes: ['header', 'date', 'slideImage', 'body', 'footer', 'number'],
  handout: ['header', 'date', 'footer', 'number'],
};
const TYPE = { header: 'hdr', date: 'dt', slideImage: 'sldImg', body: 'body', footer: 'ftr', number: 'sldNum' };
const SAMPLE = { header: 'pm.header', date: 'pm.date', slideImage: 'pm.slideImage', body: 'pm.body', footer: 'pm.footer', number: 'pm.number' };
let kind = null;   // 'notes' | 'handout' while the view is open
let fonts = [];

const pmOf = (d = store.doc) => (kind === 'notes' ? d.notesMaster : d.handoutMaster);

export function openPageMaster(k) {
  if (!store.doc) return;
  import('./ui.js').then(({ ui }) => {
    if (store.editingMaster) ui.toggleMaster();
    kind = k;
    store.view = k === 'notes' ? 'notesMaster' : 'handoutMaster';
    $('sorter-view').hidden = true; $('notes-page-view').hidden = true;
    render();
    store.emit('slide');
    ui.refreshChrome?.();
  });
  import('../io/platform.js').then((m) => m.listFonts()).then((f) => { fonts = f || []; if (kind) render(); }).catch(() => {});
}
export function closePageMaster() {
  if (!kind) return;
  kind = null;
  const v = $('pm-view'); if (v) v.hidden = true;
  import('./ui.js').then(({ ui }) => ui.setView('normal'));
}
const isOpen = () => !!kind && store.view === (kind === 'notes' ? 'notesMaster' : 'handoutMaster');

function host() {
  let v = $('pm-view');
  if (!v) {
    v = h('div', { id: 'pm-view', class: 'pm-view' });
    $('editor-area').appendChild(v);
  }
  return v;
}

function change(label, fn) { store.change(label, (d) => fn(kind === 'notes' ? d.notesMaster : d.handoutMaster, d)); }

export function render() {
  const v = host();
  if (!isOpen() || !store.doc) { v.hidden = true; if (kind && store.view !== 'notesMaster' && store.view !== 'handoutMaster') kind = null; return; }
  v.hidden = false;
  const d = store.doc;
  const pm = pmOf();
  const stage = h('div', { class: 'pm-stage' });
  const side = h('div', { class: 'pm-side' });
  v.replaceChildren(h('div', { class: 'pm-main' }, stage, side));
  // page scale: fit the stage
  const avail = { w: Math.max(200, v.clientWidth - 320), h: Math.max(200, v.clientHeight - 40) };
  const k = Math.min(avail.w / pm.size.w, avail.h / pm.size.h, 1.2);
  const page = h('div', { class: 'pm-page', 'data-kind': kind, style: `width:${pm.size.w * k}px;height:${pm.size.h * k}px` });
  stage.appendChild(page);
  // background + shapes of the master
  const decor = pm.elements.filter((e) => !e.placeholder);
  const bg = renderSlide({ id: `__pm_${kind}`, isMaster: true, isLayout: false, masterId: null, elements: decor, background: pm.background || { type: 'solid', color: '#ffffff' }, animations: [], comments: [] }, { ...d, size: pm.size }, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  bg.style.transformOrigin = '0 0'; bg.style.transform = `scale(${k})`; bg.style.position = 'absolute';
  page.appendChild(bg);
  // handout: where the slides go
  if (kind === 'handout') {
    const top = pm.elements.find((e) => e.phType === 'hdr' || e.phType === 'dt');
    const bottom = pm.elements.find((e) => e.phType === 'ftr' || e.phType === 'sldNum');
    const box = { x: 48, y: (top ? top.y + top.h : 24) + 12, w: pm.size.w - 96, h: 0 };
    box.h = (bottom ? bottom.y : pm.size.h - 24) - 12 - box.y;
    const grid = handoutGrid(pm.perPage, box);
    for (const c of gridCells(box, grid, 'horizontal', 12)) {
      const cw = grid.lines ? c.w * 0.48 : c.w;
      const ar = d.size.w / d.size.h;
      const w = Math.min(cw, c.h * ar), hh = w / ar;
      page.appendChild(h('div', { class: 'pm-cell', style: `left:${(c.x + (cw - w) / 2) * k}px;top:${(c.y + (c.h - hh) / 2) * k}px;width:${w * k}px;height:${hh * k}px` }));
      if (grid.lines) for (let y = c.y + 12; y < c.y + c.h; y += 18) page.appendChild(h('div', { class: 'pm-line', style: `left:${(c.x + cw + 8) * k}px;width:${(c.w - cw - 8) * k}px;top:${y * k}px` }));
    }
  }
  // placeholders
  const hf = d.headerFooter?.notes || {};
  const ts = pm.textStyle || {};
  for (const e of pm.elements.filter((x) => x.placeholder)) {
    const name = Object.keys(TYPE).find((n) => TYPE[n] === e.phType) || e.placeholder;
    const box = h('div', { class: `pm-ph pm-ph-${name}`, 'data-ph': name, 'data-id': e.id, style: `left:${e.x * k}px;top:${e.y * k}px;width:${e.w * k}px;height:${e.h * k}px` });
    if (name === 'slideImage') {
      const s = store.doc.slides.find((x) => x.id === store.slideId) || store.doc.slides[0];
      const w = Math.min(e.w, e.h * d.size.w / d.size.h) * k;
      const pic = renderScaled(s, d, w, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
      pic.classList.add('pm-slidepic');
      box.appendChild(pic);
    } else {
      const p0 = e.text?.paragraphs?.[0] || {}; const r0 = p0.runs?.[0] || {};
      const isBody = name === 'body';
      const font = isBody ? ts : r0;
      const sample = isBody ? t('pm.bodySample') : (fieldText(name, hf, { number: 1, lang: getLang() }) || t(SAMPLE[name]));
      box.appendChild(h('div', { class: 'pm-ph-text', text: sample, style: `font-family:${resolveFont(font.font || null, d.theme) || 'sans-serif'};font-size:${(font.size || 12) * k * 96 / 72}px;color:${resolveColor(font.color || '#000000', d.theme)};text-align:${p0.align || 'left'};justify-content:${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[e.text?.vAlign || 'top']}` }));
    }
    box.appendChild(h('div', { class: 'pm-handle', 'data-handle': '1' }));
    box.addEventListener('pointerdown', (ev) => dragPh(ev, e.id, k, ev.target.dataset.handle ? 'size' : 'move'));
    page.appendChild(box);
  }
  side.append(...panel(pm, d));
}

/** Move (or resize from the corner handle) a placeholder with the mouse; one undo step on release. */
function dragPh(ev, id, k, mode) {
  ev.preventDefault(); ev.stopPropagation();
  const node = ev.currentTarget;
  const e0 = pmOf().elements.find((x) => x.id === id);
  if (!e0) return;
  const start = { x: ev.clientX, y: ev.clientY, ex: e0.x, ey: e0.y, ew: e0.w, eh: e0.h };
  const size = pmOf().size;
  let cur = { x: e0.x, y: e0.y, w: e0.w, h: e0.h };
  node.setPointerCapture?.(ev.pointerId);
  node.classList.add('dragging');
  const move = (m) => {
    const dx = (m.clientX - start.x) / k, dy = (m.clientY - start.y) / k;
    if (mode === 'move') cur = { ...cur, x: Math.round(Math.max(0, Math.min(size.w - start.ew, start.ex + dx))), y: Math.round(Math.max(0, Math.min(size.h - start.eh, start.ey + dy))) };
    else cur = { ...cur, w: Math.round(Math.max(24, Math.min(size.w - start.ex, start.ew + dx))), h: Math.round(Math.max(16, Math.min(size.h - start.ey, start.eh + dy))) };
    Object.assign(node.style, { left: `${cur.x * k}px`, top: `${cur.y * k}px`, width: `${cur.w * k}px`, height: `${cur.h * k}px` });
  };
  const up = () => {
    node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
    node.classList.remove('dragging');
    if (cur.x !== start.ex || cur.y !== start.ey || cur.w !== start.ew || cur.h !== start.eh) change(t('pm.movePh'), (pm) => { Object.assign(pm.elements.find((x) => x.id === id), cur); });
    else render();
  };
  node.addEventListener('pointermove', move); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
}

function panel(pm, d) {
  const sec = (title, ic, ...rows) => h('div', { class: 'pm-sec' }, h('h4', { html: `${icon(ic)}<span>${t(title)}</span>` }), ...rows);
  const r = (label, ...ctl) => h('div', { class: 'pm-row' }, h('label', { text: label }), h('div', { class: 'pm-ctl' }, ...ctl));
  const def = kind === 'notes' ? defaultNotesMaster(d.size) : defaultHandoutMaster();
  const has = (n) => pm.elements.some((e) => e.phType === TYPE[n]);
  const toggle = (n, on) => change(t('pm.placeholders'), (m) => {
    m.elements = m.elements.filter((e) => e.phType !== TYPE[n]);
    if (on) {
      const src = deepClone(def.elements.find((e) => e.phType === TYPE[n]));
      const sx = m.size.w / def.size.w, sy = m.size.h / def.size.h;
      Object.assign(src, { x: Math.round(src.x * sx), y: Math.round(src.y * sy), w: Math.round(src.w * sx), h: Math.round(src.h * sy) });
      m.elements.push(src);
    }
  });
  const out = [
    h('div', { class: 'pm-head', html: `${icon(kind === 'notes' ? 'msNotesMaster' : 'msHandoutMaster')}<span>${t(kind === 'notes' ? 'cmd.viewNotesMaster' : 'cmd.viewHandoutMaster')}</span>` }),
    sec('pm.placeholders', 'msPlaceholder', ...KINDS[kind].map((n) => h('div', { class: 'pm-row pm-check' }, check(t(SAMPLE[n]), has(n), (v) => toggle(n, v))))),
    sec('pm.page', 'msOrientation',
      r(t('pm.orientation'), seg([{ value: 'portrait', label: t('pm.portrait') }, { value: 'landscape', label: t('pm.landscape') }], pm.orientation || (pm.size.w > pm.size.h ? 'landscape' : 'portrait'), (v) => change(t('pm.orientation'), (m) => setPageOrientation(m, v)))),
      kind === 'handout' ? r(t('pm.perPage'), select([1, 2, 3, 4, 6, 9].map((n) => ({ value: String(n), label: t('pm.slidesN', { n }) })), String(pm.perPage), (v) => change(t('pm.perPage'), (m) => { m.perPage = Number(v); }))) : null),
  ];
  if (kind === 'notes') {
    const ts = pm.textStyle;
    out.push(sec('pm.textStyle', 'msTextStyles',
      r(t('i.font'), fontSelect(ts.font || '', fonts, (v) => change(t('pm.textStyle'), (m) => { m.textStyle.font = v || 'theme:body'; }))),
      r(t('i.size'), numField(ts.size || 12, { min: 6, max: 72, step: 1, unit: 'pt', onChange: (v) => change(t('pm.textStyle'), (m) => { m.textStyle.size = v; }) })),
      r(t('i.color'), colorButton(ts.color || '#000000', (v) => change(t('pm.textStyle'), (m) => { m.textStyle.color = v || '#000000'; }), { allowNone: false }))));
  }
  out.push(sec('i.background', 'background',
    r(t('i.color'), colorButton(pm.background?.type === 'solid' ? pm.background.color : null, (v) => change(t('i.background'), (m) => { m.background = v ? { type: 'solid', color: v } : null; })))));
  const btn = (ic, label, fn, attrs = {}) => { const b = h('button', { type: 'button', class: 'sp-btn', html: `${icon(ic)}<span>${label}</span>`, ...attrs }); b.addEventListener('click', fn); return b; };
  out.push(h('div', { class: 'pm-buttons' },
    btn('msHeaderFooter', t('cmd.headerFooter'), () => import('./masterView.js').then((m) => m.headerFooterDialog())),
    btn('refresh', t('pm.reset'), () => change(t('pm.reset'), (m, dd) => { const fresh = kind === 'notes' ? defaultNotesMaster(dd.size) : defaultHandoutMaster(); Object.assign(m, fresh); })),
    btn('msClose', t('pm.close'), () => closePageMaster(), { 'data-pm': 'close' })));
  return out;
}

export function initPageMasters() {
  // the view belongs to the document (store.view moves with the document tabs)
  const viewKind = () => (store.view === 'notesMaster' ? 'notes' : store.view === 'handoutMaster' ? 'handout' : null);
  const re = () => { kind = viewKind(); if (!kind) { const v = $('pm-view'); if (v) v.hidden = true; return; } render(); };
  store.on('change', re); store.on('slide', re); store.on('doc', re);
  // the app's own right-click menu (never the webview's)
  $('pm-view')?.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.ContextMenu?.show(e.clientX, e.clientY, [
      { label: t('cmd.headerFooter'), icon: icon('msHeaderFooter'), action: () => import('./masterView.js').then((m) => m.headerFooterDialog()) },
      { label: t('cmd.viewNotesMaster'), icon: icon('msNotesMaster'), checked: kind === 'notes', action: () => openPageMaster('notes') },
      { label: t('cmd.viewHandoutMaster'), icon: icon('msHandoutMaster'), checked: kind === 'handout', action: () => openPageMaster('handout') },
      { separator: true },
      { label: t('pm.close'), icon: icon('msClose'), action: () => closePageMaster() },
    ]);
  });
  window.addEventListener('resize', () => { if (kind) render(); });
}
export const pageMasterKind = () => kind;
