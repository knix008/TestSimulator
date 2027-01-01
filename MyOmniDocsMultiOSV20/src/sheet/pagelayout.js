// Page layout: page setup (paper, orientation, margins, scaling, what prints), headers and footers, the print
// area and print titles, manual page breaks, the page break preview (blue break lines to drag, page numbers)
// and the page layout view (the printed pages with their margins, rulers and headers / footers to edit).
// The core (crates/sheetcore/src/pagesetup.rs) keeps the setup and cuts the sheet into pages.

import { SheetEditor } from './sheeteditor.js';
import { rangeName, parseRange, colIndex, colName } from './refs.js';
import { withObjects } from './printobjects.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const PAPERS = ['A4', 'A3', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'];
const BLUE = '#1d4ed8';
const HF_FIELDS = ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'];
export const HF_CODES = [['&P', 'page'], ['&N', 'pages'], ['&D', 'date'], ['&T', 'time'], ['&F', 'file'], ['&A', 'sheet'], ['&G', 'picture']];

/** Where a section's picture is kept, as crates/sheetcore/src/hfpics.rs names it. */
export const picturePlace = (field, i) => `${'LCR'[i]}${field.endsWith('Header') ? 'H' : 'F'}${field.startsWith('first') ? 'FIRST' : field.startsWith('even') ? 'EVEN' : ''}`;
const CM = 72 / 2.54;

/** `&L…&C…&R…` → [left, center, right] (codes kept). */
export function splitSections(text) {
  const out = ['', '', ''];
  let sec = 1;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '&' && 'LCR'.includes(s[i + 1] ?? '-')) { sec = 'LCR'.indexOf(s[i + 1]); i += 1; continue; }
    if (s[i] === '&' && s[i + 1] === '&') { out[sec] += '&&'; i += 1; continue; }
    out[sec] += s[i];
  }
  return out;
}
export const joinSections = ([l, c, r]) => `${l ? `&L${l}` : ''}${c ? `&C${c}` : ''}${r ? `&R${r}` : ''}`;

/** The header / footer field a page uses. */
const fieldOf = (hf, page, head) => {
  const k = head ? 'Header' : 'Footer';
  if (hf.differentFirst && page === 1) return `first${k}`;
  if (hf.differentOddEven && page % 2 === 0) return `even${k}`;
  return `odd${k}`;
};

// ───────────────────────── page break preview (registered with the editor)

/** The pages of the sheet, fetched again after each change. */
function refreshLayout(e) {
  const p = (e.pg ??= {});
  if (p.version === e.version && p.sheet === e.sheetIndex) return;
  if (p.loading) return;
  p.loading = true;
  const version = e.version; const sheet = e.sheetIndex;
  e.ctx.core('sheet.pageLayout', { id: e.id, sheet }).then((layout) => { p.layout = layout; p.version = version; p.sheet = sheet; }).catch(() => { p.version = version; p.sheet = sheet; }).finally(() => { p.loading = false; e.draw(); });
}

function paintBreaks(e, ctx, first, last, at) {
  if (e.pageView !== 'breaks') return;
  const L = e.pg?.layout;
  if (!L || e.pg.sheet !== e.sheetIndex) return;
  const g = e.geo;
  const box = (r1, c1, r2, c2) => { const p = at(g.x(c1), g.y(r1)); const q = at(g.x(c2 + 1), g.y(r2 + 1)); return { x: p.x, y: p.y, w: q.x - p.x, h: q.y - p.y }; };
  const clip = (a) => ({ r1: Math.max(a.r1, first.r), c1: Math.max(a.c1, first.c), r2: Math.min(a.r2, last.r + 1), c2: Math.min(a.c2, last.c + 1) });
  ctx.save();
  // Outside the printed areas: grey.
  ctx.beginPath();
  const all = box(first.r, first.c, last.r + 1, last.c + 1);
  ctx.rect(all.x, all.y, all.w, all.h);
  for (const a of L.areas ?? []) { const c = clip(a); if (c.r1 > c.r2 || c.c1 > c.c2) continue; const b = box(c.r1, c.c1, c.r2, c.c2); ctx.rect(b.x, b.y, b.w, b.h); }
  ctx.fillStyle = 'rgba(110, 110, 110, 0.38)';
  ctx.fill('evenodd');
  // Page numbers.
  ctx.font = `bold ${Math.round(44 * Math.min(1.4, e.zoom))}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(120, 120, 120, 0.35)';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  (L.pages ?? []).forEach((pg, i) => {
    if (pg.r2 < first.r || pg.r1 > last.r || pg.c2 < first.c || pg.c1 > last.c) return;
    const b = box(pg.r1, pg.c1, pg.r2, pg.c2);
    ctx.fillText(t('sheet.pg.pageN', { n: i + 1 }), b.x + b.w / 2, b.y + b.h / 2);
  });
  ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  // Break lines: solid for manual breaks and the area's edge, dashed for automatic ones.
  ctx.strokeStyle = BLUE;
  const manualRows = new Set(L.rowBreaks ?? []); const manualCols = new Set(L.colBreaks ?? []);
  for (const a of L.areas ?? []) {
    const b = box(a.r1, a.c1, a.r2, a.c2);
    ctx.lineWidth = 3; ctx.setLineDash([]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    for (const r of [...new Set([...(L.rowBreaks ?? []), ...(L.autoRowBreaks ?? [])])]) {
      if (r <= a.r1 || r > a.r2) continue;
      const y = at(0, g.y(r)).y;
      ctx.lineWidth = manualRows.has(r) ? 3 : 2; ctx.setLineDash(manualRows.has(r) ? [] : [7, 5]);
      ctx.beginPath(); ctx.moveTo(b.x, y); ctx.lineTo(b.x + b.w, y); ctx.stroke();
    }
    for (const c of [...new Set([...(L.colBreaks ?? []), ...(L.autoColBreaks ?? [])])]) {
      if (c <= a.c1 || c > a.c2) continue;
      const x = at(g.x(c), 0).x;
      ctx.lineWidth = manualCols.has(c) ? 3 : 2; ctx.setLineDash(manualCols.has(c) ? [] : [7, 5]);
      ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x, b.y + b.h); ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.restore();
}

/** The break line near a viewport point: { axis, at } (the first row / column of the page after it). */
function breakAt(e, p) {
  const L = e.pg?.layout;
  if (e.pageView !== 'breaks' || !L || e.pg.sheet !== e.sheetIndex || p.x < e.hw || p.y < e.hh) return null;
  const g = e.geo;
  for (const a of L.areas ?? []) {
    const tl = e.toView(g.x(a.c1), g.y(a.r1), a.r1, a.c1); const br = e.toView(g.x(a.c2 + 1), g.y(a.r2 + 1), a.r2, a.c2);
    if (p.x >= tl.x && p.x <= br.x) {
      for (const r of [...(L.rowBreaks ?? []), ...(L.autoRowBreaks ?? [])]) {
        if (r <= a.r1 || r > a.r2) continue;
        if (Math.abs(e.toView(0, g.y(r), r, null).y - p.y) <= 4) return { axis: 'rows', at: r, area: a };
      }
    }
    if (p.y >= tl.y && p.y <= br.y) {
      for (const c of [...(L.colBreaks ?? []), ...(L.autoColBreaks ?? [])]) {
        if (c <= a.c1 || c > a.c2) continue;
        if (Math.abs(e.toView(g.x(c), 0, null, c).x - p.x) <= 4) return { axis: 'cols', at: c, area: a };
      }
    }
  }
  return null;
}

/** Dragging a break line: it becomes a manual break where it is dropped (out of the area: removed). */
function onDown(e, event, p) {
  const b = breakAt(e, p);
  if (!b) return false;
  const g = e.geo;
  e.pg.drag = { ...b, to: b.at };
  const move = (ev) => {
    const q = e.viewPoint(ev);
    const h = e.hit(Math.max(e.hw + 1, q.x), Math.max(e.hh + 1, q.y));
    let to;
    if (b.axis === 'rows') { const top = e.toView(0, g.y(h.r), h.r, null).y; to = q.y - top > g.h(h.r) / 2 ? h.r + 1 : h.r; } else { const left = e.toView(g.x(h.c), 0, null, h.c).x; to = q.x - left > g.w(h.c) / 2 ? h.c + 1 : h.c; }
    e.pg.drag.to = to;
    e.draw();
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    const d = e.pg.drag;
    e.pg.drag = null;
    const lo = b.axis === 'rows' ? b.area.r1 : b.area.c1; const hi = b.axis === 'rows' ? b.area.r2 : b.area.c2;
    if (d.to !== d.at) e.apply('pageBreak', [{ op: 'pageBreak', sheet: e.sheetIndex, mode: 'move', axis: b.axis, from: d.at, to: d.to <= lo || d.to > hi ? 0 : d.to }]);
    else e.draw();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  return true;
}

function hover(e, p) {
  const b = breakAt(e, p);
  return b ? (b.axis === 'rows' ? 'row-resize' : 'col-resize') : '';
}

function afterPaint(e, ctx) {
  if (e.pageView === 'breaks') {
    refreshLayout(e);
    const d = e.pg?.drag;
    if (d) {
      const g = e.geo;
      ctx.save(); ctx.strokeStyle = BLUE; ctx.lineWidth = 3; ctx.setLineDash([3, 3]);
      ctx.beginPath();
      if (d.axis === 'rows') { const y = e.toView(0, g.y(d.to), d.to, null).y; ctx.moveTo(e.hw, y); ctx.lineTo(e.viewW, y); } else { const x = e.toView(g.x(d.to), 0, null, d.to).x; ctx.moveTo(x, e.hh); ctx.lineTo(x, e.viewH); }
      ctx.stroke(); ctx.restore();
    }
  }
  pageLayoutView(e);
}

SheetEditor.hooks.cells.push(paintBreaks);
SheetEditor.hooks.over.push(afterPaint);
SheetEditor.hooks.down.push(onDown);
SheetEditor.hooks.hover.push(hover);

// ───────────────────────── page layout view

const LAYOUT_CSS = `html,body{background:#d9dce1!important}body{padding:18px 0 30px}
.pl-page{position:relative;margin:0 auto 28px;width:max-content;padding:20px 0 0 20px}
.pl-ruler-h{position:absolute;left:20px;right:0;top:0;height:16px;background:#f7f7f7;border:1px solid #bbb;box-sizing:border-box;overflow:hidden;font:9px system-ui,sans-serif;color:#555}
.pl-ruler-v{position:absolute;left:0;top:20px;bottom:0;width:16px;background:#f7f7f7;border:1px solid #bbb;box-sizing:border-box;overflow:hidden;font:9px system-ui,sans-serif;color:#555}
.pl-ruler-h i,.pl-ruler-v i{position:absolute;background:#888}.pl-ruler-h i{bottom:0;width:1px}.pl-ruler-v i{right:0;height:1px}
.pl-ruler-h b,.pl-ruler-v b{position:absolute;font-weight:400}.pl-ruler-h .m,.pl-ruler-v .m{position:absolute;background:rgba(37,99,235,.18)}
section.sp{box-shadow:0 2px 10px rgba(0,0,0,.25);background:#fff}
.pl-margins{position:absolute;border:1px dashed #9aa3af;pointer-events:none}
.pl-hf{position:absolute;left:0;right:0;display:flex;gap:4px;padding:0 6mm;box-sizing:border-box;z-index:2}
.pl-hf>div{flex:1;min-height:5mm;outline:none;border:1px dashed transparent;font:10pt system-ui,sans-serif;color:transparent;white-space:pre;overflow:hidden;cursor:text}
.pl-hf>div:nth-child(2){text-align:center}.pl-hf>div:nth-child(3){text-align:right}
.pl-hf:hover>div{border-color:#9aa3af}
.pl-hf>div:focus{color:#111;background:#fffbe6;border-color:#2563eb}
.pl-hf>div:empty:hover::before{content:attr(data-placeholder);color:#9aa3af}`;

function pageLayoutView(e) {
  let host = e.body.querySelector('.sheet-pagelayout');
  if (e.pageView !== 'layout') { host?.remove(); return; }
  if (!host) {
    host = document.createElement('div');
    host.className = 'sheet-pagelayout';
    host.innerHTML = '<iframe class="sheet-pagelayout-frame" title=""></iframe>';
    e.body.append(host);
  }
  const p = (e.pl ??= {});
  const key = `${e.version}:${e.sheetIndex}:${e.zoom}`;
  if (p.key === key || p.loading) return;
  p.loading = true;
  const sheet = e.sheetIndex;
  Promise.all([
    withObjects(e, { sheet, file: e.ctx.docName?.() ?? '' }),
    e.ctx.core('sheet.pageLayout', { id: e.id, sheet }),
  ]).then(([print, layout]) => {
    p.key = key;
    const frame = host.querySelector('iframe');
    frame.title = t('sheet.pg.viewLayout');
    frame.onload = () => decorate(e, frame, layout);
    frame.srcdoc = print.html.replace('</style>', `${LAYOUT_CSS}</style>`);
  }).catch(() => {}).finally(() => { p.loading = false; });
}

/** Rulers, margin guides and header / footer fields to type in, on every page. */
function decorate(e, frame, layout) {
  const doc = frame.contentDocument;
  if (!doc) return;
  const setup = layout.setup;
  const m = setup.margins;
  const hf = setup.headerFooter;
  doc.body.style.zoom = String(e.zoom);
  for (const section of doc.querySelectorAll('section.sp')) {
    const page = Number(section.dataset.page) || 1;
    const wrap = doc.createElement('div');
    wrap.className = 'pl-page';
    section.before(wrap);
    wrap.append(section);
    const wmm = parseFloat(section.style.width); const hmm = parseFloat(section.style.height);
    const ruler = (vertical, len, from, to) => {
      const r = doc.createElement('div');
      r.className = vertical ? 'pl-ruler-v' : 'pl-ruler-h';
      let html = `<span class="m" style="${vertical ? `top:${from}mm;height:${len - from - to}mm;left:0;right:0` : `left:${from}mm;width:${len - from - to}mm;top:0;bottom:0`}"></span>`;
      for (let mm = 0; mm <= len; mm += 5) {
        const big = mm % 10 === 0;
        html += vertical ? `<i style="top:${mm}mm;width:${big ? 7 : 4}px"></i>` : `<i style="left:${mm}mm;height:${big ? 7 : 4}px"></i>`;
        if (big && mm) html += vertical ? `<b style="top:calc(${mm}mm - 6px);left:1px">${mm / 10}</b>` : `<b style="left:calc(${mm}mm + 2px);top:0">${mm / 10}</b>`;
      }
      r.innerHTML = html;
      return r;
    };
    wrap.prepend(ruler(true, hmm, m.top * 25.4, m.bottom * 25.4));
    wrap.prepend(ruler(false, wmm, m.left * 25.4, m.right * 25.4));
    const guide = doc.createElement('div');
    guide.className = 'pl-margins';
    guide.style.cssText = `left:${m.left * 25.4}mm;right:${m.right * 25.4}mm;top:${m.top * 25.4}mm;bottom:${m.bottom * 25.4}mm`;
    section.append(guide);
    for (const head of [true, false]) {
      const field = fieldOf(hf, page, head);
      const parts = splitSections(hf[field]);
      const zone = doc.createElement('div');
      zone.className = `pl-hf ${head ? 'pl-head' : 'pl-foot'}`;
      zone.style.cssText = head ? `top:${m.header * 25.4}mm` : `bottom:${m.footer * 25.4}mm`;
      zone.dataset.field = field;
      zone.innerHTML = parts.map((text, i) => `<div contenteditable="plaintext-only" spellcheck="false" data-sec="${i}" data-placeholder="${escapeHtml(t(head ? 'sheet.pg.addHeader' : 'sheet.pg.addFooter'))}">${escapeHtml(text)}</div>`).join('');
      zone.addEventListener('focusout', () => {
        const next = joinSections([...zone.children].map((d) => d.textContent ?? ''));
        if (next !== (hf[field] ?? '')) e.apply('headerFooter', [{ op: 'pageSetup', sheet: e.sheetIndex, setup: { headerFooter: { [field]: next } } }]);
      });
      zone.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); ev.target.blur(); } if (ev.key === 'Escape') { ev.target.textContent = parts[Number(ev.target.dataset.sec)]; ev.target.blur(); } });
      section.append(zone);
    }
  }
}

// ───────────────────────── commands

const inch2cm = (v) => Math.round(v * 2.54 * 100) / 100;
const cm2inch = (v) => Math.round((Number(v) / 2.54) * 10000) / 10000;

/** "1:2" / "$1:$2" → [0, 1]; "A:B" → [0, 1]; "" → null. */
export function parseLines(text, rows) {
  const s = String(text ?? '').replace(/\$/g, '').replace(/^.*!/, '').trim();
  if (!s) return null;
  const [a, b = a] = s.split(':');
  if (rows) { const x = Number(a); const y = Number(b); return x >= 1 && y >= 1 ? [Math.min(x, y) - 1, Math.max(x, y) - 1] : undefined; }
  if (!/^[A-Za-z]{1,3}$/.test(a) || !/^[A-Za-z]{1,3}$/.test(b)) return undefined;
  const x = colIndex(a.toUpperCase()); const y = colIndex(b.toUpperCase());
  return x >= 0 && y >= 0 ? [Math.min(x, y), Math.max(x, y)] : undefined;
}
const linesText = (pair, rows) => (pair ? (rows ? `$${pair[0] + 1}:$${pair[1] + 1}` : `$${colName(pair[0])}:$${colName(pair[1])}`) : '');

export function pageLayoutPart(ctx) {
  const { app, ed, S, has, C } = ctx;
  const page = () => ed().sheet.page ?? {};
  const setup = (label, patch) => ed().apply(label, [{ op: 'pageSetup', sheet: S(), setup: patch }]);
  const view = (v) => { const e = ed(); e.pageView = v === 'normal' ? null : v; if (v === 'breaks') e.pg = { ...(e.pg ?? {}), version: undefined }; if (v === 'layout') e.pl = {}; e.draw(); app.refresh?.(e, 'view'); };

  async function pageSetupDialog() {
    const p = page();
    const m = p.margins ?? {};
    const num = (id, value, step = 0.1, min = 0, max = 50) => `<input type="number" data-pg="${id}" value="${value}" step="${step}" min="${min}" max="${max}">`;
    const check = (id, on) => `<input type="checkbox" data-pg="${id}" ${on ? 'checked' : ''}>`;
    const area = (p.printArea ?? []).map((r) => rangeName(r)).join(',');
    const body = `<div class="pg-setup">
      <h3>${escapeHtml(t('sheet.pg.tabPage'))}</h3>${formRows([
        formRow('shPgLandscape', t('sheet.pg.orientation'), `<select data-pg="landscape">${opt('0', t('sheet.pg.portrait'), p.landscape ? '1' : '0')}${opt('1', t('sheet.pg.landscape'), p.landscape ? '1' : '0')}</select>`),
        formRow('shPgPaper', t('sheet.pg.paper'), `<select data-pg="paper">${PAPERS.map((x) => opt(x, x, p.paper ?? 'A4')).join('')}</select>`),
        formRow('zoomIn', t('sheet.pg.scaling'), `<select data-pg="fit">${opt('0', t('sheet.pg.adjustTo'), p.fit ? '1' : '0')}${opt('1', t('sheet.pg.fitTo'), p.fit ? '1' : '0')}</select>`),
        formRow('percent', t('sheet.pg.scale'), num('scale', p.scale ?? 100, 5, 10, 400)),
        formRow('columns', t('sheet.pg.fitWide'), num('fitWidth', p.fitWidth ?? 1, 1, 0, 999)),
        formRow('shRowHeight', t('sheet.pg.fitTall'), num('fitHeight', p.fitHeight ?? 1, 1, 0, 999)),
        formRow('shPgOrder', t('sheet.pg.pageOrder'), `<select data-pg="pageOrder">${opt('downThenOver', t('sheet.pg.downThenOver'), p.pageOrder)}${opt('overThenDown', t('sheet.pg.overThenDown'), p.pageOrder)}</select>`),
        formRow('shPgFirstNumber', t('sheet.pg.firstPage'), `<input type="number" data-pg="firstPage" value="${p.firstPage ?? ''}" min="0" placeholder="${escapeHtml(t('sheet.pg.auto'))}">`),
      ], 170)}
      <h3>${escapeHtml(t('sheet.pg.tabMargins'))} (cm)</h3>${formRows([
        formRow('shPgMargins', t('sheet.pg.top'), num('top', inch2cm(m.top ?? 0.75))),
        formRow('shPgMargins', t('sheet.pg.bottom'), num('bottom', inch2cm(m.bottom ?? 0.75))),
        formRow('shPgMargins', t('sheet.pg.left'), num('left', inch2cm(m.left ?? 0.7))),
        formRow('shPgMargins', t('sheet.pg.right'), num('right', inch2cm(m.right ?? 0.7))),
        formRow('shPgHeaderFooter', t('sheet.pg.headerMargin'), num('header', inch2cm(m.header ?? 0.3))),
        formRow('shPgHeaderFooter', t('sheet.pg.footerMargin'), num('footer', inch2cm(m.footer ?? 0.3))),
        formRow('alignCenter', t('sheet.pg.centerH'), check('centerH', p.centerH)),
        formRow('valignMiddle', t('sheet.pg.centerV'), check('centerV', p.centerV)),
      ], 170)}
      <h3>${escapeHtml(t('sheet.pg.tabSheet'))}</h3>${formRows([
        formRow('shPgAreaSet', t('sheet.pg.printArea'), `<input data-pg="printArea" value="${escapeHtml(area)}" placeholder="A1:H40">`),
        formRow('shPgTitles', t('sheet.pg.titleRows'), `<input data-pg="titleRows" value="${escapeHtml(linesText(p.titleRows, true))}" placeholder="$1:$1">`),
        formRow('shPgTitles', t('sheet.pg.titleCols'), `<input data-pg="titleCols" value="${escapeHtml(linesText(p.titleCols, false))}" placeholder="$A:$A">`),
        formRow('grid', t('sheet.pg.gridlines'), check('gridlines', p.gridlines)),
        formRow('shPgHeadings', t('sheet.pg.headings'), check('headings', p.headings)),
        formRow('shPgBlackWhite', t('sheet.pg.blackWhite'), check('blackWhite', p.blackWhite)),
        formRow('shPgDraft', t('sheet.pg.draft'), check('draft', p.draft)),
        formRow('comment', t('sheet.pg.notes'), `<select data-pg="notes">${['', 'atEnd', 'asDisplayed'].map((x) => opt(x, t(`sheet.pg.notes.${x || 'none'}`), p.notes ?? '')).join('')}</select>`),
        formRow('warning', t('sheet.pg.errors'), `<select data-pg="errors">${['', 'blank', 'dash', 'NA'].map((x) => opt(x, t(`sheet.pg.errors.${x || 'shown'}`), p.errors ?? '')).join('')}</select>`),
      ], 170)}</div>`;
    const v = await bodyDialog({
      title: t('sheet.pg.pageSetup'), glyph: 'shPgSetup', width: 520, body,
      read: (box) => {
        const val = (id) => box.querySelector(`[data-pg="${id}"]`);
        const n = (id) => Number(val(id).value);
        const rows = parseLines(val('titleRows').value, true); const cols = parseLines(val('titleCols').value, false);
        const ranges = val('printArea').value.split(/[,;]/).map((x) => x.trim()).filter(Boolean).map((x) => parseRange(x.replace(/\$/g, '').replace(/^.*!/, '')));
        if (rows === undefined || cols === undefined || ranges.some((r) => !r)) { app.notify('warning', t('sheet.pg.badRef')); return null; }
        return {
          setup: {
            landscape: val('landscape').value === '1', paper: val('paper').value, fit: val('fit').value === '1',
            scale: Math.max(10, Math.min(400, Math.round(n('scale') || 100))), fitWidth: Math.max(0, Math.round(n('fitWidth'))), fitHeight: Math.max(0, Math.round(n('fitHeight'))),
            pageOrder: val('pageOrder').value, firstPage: val('firstPage').value === '' ? null : Math.max(0, Math.round(n('firstPage'))),
            margins: { top: cm2inch(n('top')), bottom: cm2inch(n('bottom')), left: cm2inch(n('left')), right: cm2inch(n('right')), header: cm2inch(n('header')), footer: cm2inch(n('footer')) },
            centerH: val('centerH').checked, centerV: val('centerV').checked, gridlines: val('gridlines').checked, headings: val('headings').checked, blackWhite: val('blackWhite').checked, draft: val('draft').checked, notes: val('notes').value, errors: val('errors').value,
          },
          ranges, rows, cols,
        };
      },
    });
    if (!v) return;
    await ed().apply('pageSetup', [
      { op: 'pageSetup', sheet: S(), setup: v.setup },
      ranges(v.ranges),
      { op: 'printTitles', sheet: S(), rows: v.rows, cols: v.cols },
    ]);
  }
  const ranges = (list) => (list.length ? { op: 'printArea', sheet: S(), mode: 'set', ranges: list } : { op: 'printArea', sheet: S(), mode: 'clear' });

  async function headerFooterDialog() {
    const hf = page().headerFooter ?? {};
    const group = (field) => {
      const parts = splitSections(hf[field]);
      return formRow(field.endsWith('Header') ? 'shPgHeader' : 'shPgFooter', t(`sheet.pg.${field}`), `<span class="pg-hf-row">${['left', 'center', 'right'].map((side, i) => `<input data-hf="${field}:${i}" value="${escapeHtml(parts[i])}" placeholder="${escapeHtml(t(`sheet.pg.${side}Section`))}" aria-label="${escapeHtml(`${t(`sheet.pg.${field}`)} · ${t(`sheet.pg.${side}Section`)}`)}">`).join('')}</span>`);
    };
    const codes = HF_CODES.map(([code, id]) => `<button type="button" class="button" data-hf-code="${code}" title="${escapeHtml(t(`sheet.pg.code.${id}`))}">${icon(`shPgCode${id[0].toUpperCase()}${id.slice(1)}`)}<span>${escapeHtml(t(`sheet.pg.code.${id}`))}</span></button>`).join('');
    const body = `<div class="pg-hf">
      <div class="pg-hf-codes">${codes}</div>
      <div class="pg-hf-pics" data-hf-pics></div>
      ${formRows([
        group('oddHeader'), group('oddFooter'),
        formRow('shPgFirstPage', t('sheet.pg.differentFirst'), `<input type="checkbox" data-hfopt="differentFirst" ${hf.differentFirst ? 'checked' : ''}>`),
        group('firstHeader'), group('firstFooter'),
        formRow('shPgOddEven', t('sheet.pg.differentOddEven'), `<input type="checkbox" data-hfopt="differentOddEven" ${hf.differentOddEven ? 'checked' : ''}>`),
        group('evenHeader'), group('evenFooter'),
      ], 150)}</div>`;
    let last = null;
    // The pictures by their place; only those whose section still has its &G are kept at the end.
    const pics = { ...(ed().sheet.view?.headerPics ?? {}) };
    const placeOf = (input) => { const [f, i] = input.dataset.hf.split(':'); return picturePlace(f, Number(i)); };
    const listPictures = (box) => {
      const used = [...box.querySelectorAll('[data-hf]')].filter((x) => x.value.includes('&G') && pics[placeOf(x)]);
      box.querySelector('[data-hf-pics]').innerHTML = used.map((x) => { const p = pics[placeOf(x)]; return `<label class="pg-hf-pic"><img alt="" src="${escapeHtml(p.src)}"/><span>${escapeHtml(x.getAttribute('aria-label'))}</span><span>${escapeHtml(t('sheet.pg.pictureHeight'))}</span><input type="number" min="0.2" max="20" step="0.1" data-hf-tall="${placeOf(x)}" value="${(p.h / CM).toFixed(1)}"/></label>`; }).join('');
    };
    async function pickPicture(box, input) {
      const file = (await app.choosePictures())[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { app.notify('warning', t('sheet.pg.bigPicture')); return; }
      const src = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
      const [w, h] = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve([i.naturalWidth || 1, i.naturalHeight || 1]); i.onerror = () => resolve([1, 1]); i.src = src; });
      const tall = Math.min(1.5 * CM, h * 0.75);
      pics[placeOf(input)] = { src, w: (w / h) * tall, h: tall };
      if (!input.value.includes('&G')) input.setRangeText('&G', input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
      listPictures(box);
    }
    const v = await bodyDialog({
      title: t('sheet.pg.headerFooter'), glyph: 'shPgHeaderFooter', width: 700, body,
      onMount: (box) => {
        const sync = () => {
          for (const input of box.querySelectorAll('[data-hf]')) {
            const f = input.dataset.hf.split(':')[0];
            input.disabled = (f.startsWith('first') && !box.querySelector('[data-hfopt="differentFirst"]').checked) || (f.startsWith('even') && !box.querySelector('[data-hfopt="differentOddEven"]').checked);
          }
        };
        sync();
        listPictures(box);
        box.addEventListener('change', (ev) => {
          sync();
          const p = pics[ev.target.dataset?.hfTall];
          const tall = Number(ev.target.value) * CM;
          if (p && tall > 0) { pics[ev.target.dataset.hfTall] = { ...p, w: (p.w / p.h) * tall, h: tall }; return; }
          if (ev.target.matches('[data-hf]')) listPictures(box);
        });
        box.addEventListener('focusin', (ev) => { if (ev.target.matches('[data-hf]')) last = ev.target; });
        box.addEventListener('pointerdown', (ev) => { if (ev.target.closest('[data-hf-code]')) ev.preventDefault(); });
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-hf-code]');
          if (!b) return;
          const input = last ?? box.querySelector('[data-hf="oddHeader:1"]');
          if (b.dataset.hfCode === '&G') { pickPicture(box, input); return; }
          input.setRangeText(b.dataset.hfCode, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
          input.focus();
        });
      },
      read: (box) => {
        const out = { differentFirst: box.querySelector('[data-hfopt="differentFirst"]').checked, differentOddEven: box.querySelector('[data-hfopt="differentOddEven"]').checked };
        const kept = {};
        for (const f of HF_FIELDS) {
          const parts = [0, 1, 2].map((i) => box.querySelector(`[data-hf="${f}:${i}"]`).value);
          parts.forEach((x, i) => { const at = picturePlace(f, i); if (x.includes('&G') && pics[at]) kept[at] = pics[at]; });
          out[f] = joinSections(parts);
        }
        return { out, kept };
      },
    });
    if (v) await ed().apply('headerFooter', [{ op: 'pageSetup', sheet: S(), setup: { headerFooter: v.out } }, { op: 'view', sheet: S(), headerPics: v.kept }]);
  }

  async function titlesDialog() {
    const p = page();
    const v = await formDialog({
      title: t('sheet.pg.printTitles'), icon: 'shPgTitles',
      fields: [
        { id: 'rows', label: t('sheet.pg.titleRows'), icon: 'shRowHeight', value: linesText(p.titleRows, true), placeholder: '$1:$1', autofocus: true },
        { id: 'cols', label: t('sheet.pg.titleCols'), icon: 'shColWidth', value: linesText(p.titleCols, false), placeholder: '$A:$A' },
      ],
    });
    if (!v) return;
    const rows = parseLines(v.rows, true); const cols = parseLines(v.cols, false);
    if (rows === undefined || cols === undefined) { app.notify('warning', t('sheet.pg.badRef')); return; }
    await ed().apply('printTitles', [{ op: 'printTitles', sheet: S(), rows, cols }]);
  }

  const hasBreak = () => { if (!has()) return false; const p = page(); const { r, c } = ed().sel.active; return (p.rowBreaks ?? []).includes(r) || (p.colBreaks ?? []).includes(c); };
  const commands = {
    'sh.pageSetup': C('sheet.pg.pageSetup', 'shPgSetup', () => pageSetupDialog()),
    'sh.headerFooter': C('sheet.pg.headerFooter', 'shPgHeaderFooter', () => headerFooterDialog()),
    'sh.landscape': C('sheet.pg.landscape', 'shPgLandscape', () => setup('orientation', { landscape: !page().landscape }), { checked: () => has() && Boolean(page().landscape) }),
    'sh.printAreaSet': C('sheet.pg.printAreaSet', 'shPgAreaSet', () => ed().apply('printArea', [{ op: 'printArea', sheet: S(), mode: 'set', ranges: ed().sel.ranges }])),
    'sh.printAreaAdd': C('sheet.pg.printAreaAdd', 'shPgAreaAdd', () => ed().apply('printArea', [{ op: 'printArea', sheet: S(), mode: 'add', ranges: ed().sel.ranges }]), { enabled: () => has() && Boolean(page().printArea?.length) }),
    'sh.printAreaClear': C('sheet.pg.printAreaClear', 'shPgAreaClear', () => ed().apply('printArea', [{ op: 'printArea', sheet: S(), mode: 'clear' }]), { enabled: () => has() && Boolean(page().printArea?.length) }),
    'sh.printTitles': C('sheet.pg.printTitles', 'shPgTitles', () => titlesDialog()),
    'sh.breakInsert': C('sheet.pg.breakInsert', 'shPgBreakInsert', () => { const { r, c } = ed().sel.active; if (!r && !c) { app.notify('info', t('sheet.pg.breakWhere')); return; } ed().apply('pageBreak', [{ op: 'pageBreak', sheet: S(), mode: 'insert', r, c }]); }),
    'sh.breakRemove': C('sheet.pg.breakRemove', 'shPgBreakRemove', () => { const { r, c } = ed().sel.active; ed().apply('pageBreak', [{ op: 'pageBreak', sheet: S(), mode: 'remove', r, c }]); }, { enabled: hasBreak }),
    'sh.breaksReset': C('sheet.pg.breaksReset', 'shPgBreakReset', () => ed().apply('pageBreak', [{ op: 'pageBreak', sheet: S(), mode: 'reset' }]), { enabled: () => has() && Boolean(page().rowBreaks?.length || page().colBreaks?.length) }),
    'sh.viewNormal': C('sheet.pg.viewNormal', 'shPgViewNormal', () => view('normal'), { checked: () => has() && !ed().pageView }),
    'sh.viewBreaks': C('sheet.pg.viewBreaks', 'shPgViewBreaks', () => view('breaks'), { checked: () => has() && ed().pageView === 'breaks' }),
    'sh.viewLayout': C('sheet.pg.viewLayout', 'shPgViewLayout', () => view('layout'), { checked: () => has() && ed().pageView === 'layout' }),
  };
  /** The Format menu's page layout submenu. */
  const formatMenu = (menuItems) => [{ label: t('sheet.pg.menu'), icon: 'shPgSetup', items: menuItems(['sh.pageSetup', 'sh.headerFooter', 'sh.landscape', 'sep', 'sh.printAreaSet', 'sh.printAreaAdd', 'sh.printAreaClear', 'sh.printTitles', 'sep', 'sh.breakInsert', 'sh.breakRemove', 'sh.breaksReset']) }];
  const viewMenu = (menuItems) => menuItems(['sh.viewNormal', 'sh.viewBreaks', 'sh.viewLayout']);
  return { commands, formatMenu, viewMenu };
}
