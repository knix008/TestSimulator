// Insert / format dialogs: table, icon, SmartArt, symbol, hyperlink, slide size, background,
// find & replace, chart data, show setup, equation, date, slide number, WordArt, properties.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, L, getLang } from '../core/i18n.js';
import { escapeHtml, uid } from '../core/util.js';
import { plainText, titleElement, SLIDE_SIZES, SIZE_GROUPS, resizeDoc, makeElement, textBody, paragraph, docStats, walkElements } from '../core/model.js';
import { ICONS, ICON_CATS, iconSvg } from '../render/iconLib.js';
import { openDialog, toast } from './dialogs.js';
import { h, select, numField, check, seg, ibtn } from './controls.js';
import { icon } from './uiIcons.js';
import * as ops from './ops.js';
import { listMonitors } from '../io/platform.js';
import { backgroundSection } from './inspector.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));

export function tableDialog() {
  const st = { rows: 4, cols: 4 };
  const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(10,18px);gap:2px;margin-top:8px' });
  const cells = [];
  const paint = () => cells.forEach((c) => { c.style.background = c._r < st.rows && c._c < st.cols ? 'var(--accent)' : 'var(--bg-tertiary)'; });
  for (let r = 0; r < 8; r++) for (let c = 0; c < 10; c++) {
    const cell = h('div', { style: 'width:18px;height:14px;border:1px solid var(--border);border-radius:2px;cursor:pointer' });
    cell._r = r; cell._c = c;
    cell.addEventListener('mouseenter', () => { st.rows = r + 1; st.cols = c + 1; rf.input.value = st.rows; cf.input.value = st.cols; paint(); });
    cell.addEventListener('click', () => ctx.q('.dialog-footer button.primary').click());
    cells.push(cell); grid.appendChild(cell);
  }
  const rf = numField(4, { min: 1, max: 50, onChange: (v) => { st.rows = v; paint(); } });
  const cf = numField(4, { min: 1, max: 20, onChange: (v) => { st.cols = v; paint(); } });
  paint();
  const ctx = openDialog({ id: 'table', title: t('dlg.tableTitle'), icon: 'table', size: 'm', body: form(frow(t('dlg.rows'), rf), frow(t('dlg.cols'), cf), grid), buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'table', action: () => { ops.insertTable(st.rows, st.cols); } }] });
}

export function iconDialog() {
  const body = h('div');
  const search = h('input', { type: 'search', placeholder: t('dlg.search'), style: 'width:100%;margin-bottom:8px' });
  const list = h('div', { style: 'max-height:460px;overflow:auto' });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.innerHTML = '';
    for (const cat of ICON_CATS) {
      const names = Object.entries(ICONS).filter(([n, v]) => v.cat === cat.id && (!q || n.includes(q) || (v.ko || '').includes(q) || (v.en || '').toLowerCase().includes(q)));
      if (!names.length) continue;
      list.appendChild(h('div', { class: 'gallery-head', text: L(cat) }));
      const g = h('div', { class: 'gallery-grid' });
      for (const [n, v] of names) {
        const c = h('button', { type: 'button', class: 'gallery-cell', title: L(v), html: iconSvg(n, 'currentColor', 28) });
        c.addEventListener('click', () => { ops.insertIcon(n); ctx.close(); });
        g.appendChild(c);
      }
      list.appendChild(g);
    }
  };
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => e.stopPropagation());
  body.append(search, list);
  draw();
  const ctx = openDialog({ id: 'icons', title: t('dlg.iconTitle'), icon: 'icons', size: 'l', body, buttons: [{ label: t('btn.close'), value: null }] });
}

export const SMARTART_KINDS = [
  { id: 'list', ko: '목록', en: 'List' }, { id: 'process', ko: '프로세스', en: 'Process' }, { id: 'cycle', ko: '주기', en: 'Cycle' },
  { id: 'hierarchy', ko: '계층 구조', en: 'Hierarchy' }, { id: 'pyramid', ko: '피라미드', en: 'Pyramid' }, { id: 'matrix', ko: '행렬', en: 'Matrix' },
  { id: 'timeline', ko: '시간 표시 막대', en: 'Timeline' }, { id: 'venn', ko: '벤 다이어그램', en: 'Venn' },
];
export function smartArtDialog(kind = 'process') {
  const st = { kind };
  const ta = h('textarea', { class: 'dlg-text', style: 'min-height:160px' });
  ta.value = getLang() === 'ko' ? '계획\n실행\n검토\n개선' : 'Plan\nDo\nCheck\nAct';
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  const body = form(frow(t('cmd.smartart'), select(SMARTART_KINDS.map((k) => ({ value: k.id, label: L(k) })), kind, (v) => { st.kind = v; })), h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('dlg.smartItems') }), h('div', { class: 'dlg-ctl' }, ta)));
  openDialog({ id: 'smartart', title: t('dlg.smartTitle'), icon: 'smartart', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'smartart', action: () => { const items = ta.value.split('\n').map((s) => s.trim()).filter(Boolean); if (items.length) ops.insertSmartArt(st.kind, items); } }] });
}

const SYMBOLS = '←↑→↓↔↕⇐⇒⇔∀∂∃∅∇∈∉∑∏√∝∞∠∧∨∩∪∫≈≠≡≤≥⊂⊃⊆⊇⊕⊗°±×÷¹²³½¼¾€£¥₩©®™§¶•…‰′″αβγδεζηθλμπρστφχψωΓΔΘΛΞΠΣΦΨΩ★☆♠♣♥♦✓✔✕✗☐☑☒♪♫☀☁☂☎✈⚑⚠⚡☺☹❤✿❄☯';
export function symbolDialog() {
  const g = h('div', { class: 'gallery-grid' });
  for (const ch of SYMBOLS) {
    const c = h('button', { type: 'button', class: 'gallery-cell', style: 'font-size:20px', text: ch });
    c.addEventListener('click', () => { insertString(ch); ctx.close(); });
    g.appendChild(c);
  }
  const ctx = openDialog({ id: 'symbol', title: t('dlg.symbolTitle'), icon: 'symbol', size: 'm', body: g, buttons: [{ label: t('btn.close'), value: null }] });
}
async function insertString(s) {
  const { canvas } = await import('./canvas.js');
  if (canvas.editing) { canvas.editing.el.focus(); document.execCommand('insertText', false, s); return; }
  ops.insertText(s);
}

export function linkDialog() {
  const el = store.selected()[0];
  if (!el) return;
  const cur = el.link || null;
  const st = { kind: cur?.kind || 'url', url: cur?.url || 'https://', slide: cur?.slide || store.doc.slides[0].id };
  const url = h('input', { type: 'text', value: st.url });
  url.addEventListener('keydown', (e) => e.stopPropagation());
  const slides = select(store.doc.slides.map((s, i) => ({ value: s.id, label: `${i + 1}. ${plainText(titleElement(s)?.text).split(/\r?\n/)[0].slice(0, 60)}` })), st.slide, (v) => { st.slide = v; });
  const kinds = [{ value: 'url', label: t('i.linkUrl') }, { value: 'slide', label: t('i.linkSlide') }, { value: 'next', label: t('show.next') }, { value: 'prev', label: t('show.prev') }, { value: 'first', label: '⏮' }, { value: 'last', label: '⏭' }, { value: 'end', label: t('show.exit') }];
  const body = form(frow(t('dlg.linkTarget'), select(kinds, st.kind, (v) => { st.kind = v; })), frow(t('i.linkUrl'), url), frow(t('i.linkSlide'), slides));
  openDialog({ id: 'link', title: t('dlg.linkTitle'), icon: 'link', size: 'm', body, buttons: [
    { label: t('dlg.removeLink'), left: true, icon: 'trash', action: () => ops.updateSel(t('cmd.link'), (x) => { delete x.link; }) },
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => ops.updateSel(t('cmd.link'), (x) => { x.link = st.kind === 'url' ? { kind: 'url', url: url.value.trim() } : st.kind === 'slide' ? { kind: 'slide', slide: st.slide } : { kind: st.kind }; }) },
  ] });
}

const SIZE_LABEL = { '16:9': '16:9 (1280×720)', '4:3': '4:3', '16:10': '16:10', '1:1': '1:1', '9:16': '9:16', 'a4': 'A4 가로/Landscape', 'a4-portrait': 'A4 세로/Portrait', 'letter': 'Letter Landscape', 'letter-portrait': 'Letter Portrait',
  'a3-portrait': 'A3 Portrait', 'a3-landscape': 'A3 Landscape', 'poster-portrait': 'Poster Portrait', 'poster-landscape': 'Poster Landscape', 'card-landscape': 'Card 7×5', 'card-portrait': 'Card 5×7', 'postcard': 'Postcard 6×4' };
export function sizeOptions() {
  return Object.entries(SIZE_GROUPS).flatMap(([, keys]) => keys.map((k) => ({ value: k, label: `${SIZE_LABEL[k] || k} — ${SLIDE_SIZES[k].w}×${SLIDE_SIZES[k].h}` }))).concat([{ value: 'custom', label: 'Custom' }]);
}
export function slideSizeDialog() {
  const d = store.doc;
  const st = { preset: d.size.preset || 'custom', w: d.size.w, h: d.size.h, mode: 'fit' };
  const wf = numField(st.w, { min: 100, max: 10000, unit: 'px', onChange: (v) => { st.w = v; st.preset = 'custom'; } });
  const hf = numField(st.h, { min: 100, max: 10000, unit: 'px', onChange: (v) => { st.h = v; st.preset = 'custom'; } });
  const body = form(
    frow(t('dlg.sizePreset'), select(sizeOptions(), st.preset, (v) => { st.preset = v; if (SLIDE_SIZES[v]) { st.w = SLIDE_SIZES[v].w; st.h = SLIDE_SIZES[v].h; wf.input.value = st.w; hf.input.value = st.h; } })),
    frow(t('dlg.width'), wf), frow(t('dlg.height'), hf),
    frow(t('dlg.scaleMode'), seg([{ value: 'fit', label: t('dlg.fitMode') }, { value: 'scale', label: t('dlg.scale') }], 'fit', (v) => { st.mode = v; })),
  );
  openDialog({ id: 'slidesize', title: t('dlg.sizeTitle'), icon: 'sizeSlide', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.apply'), primary: true, action: () => {
    store.change(t('cmd.slideSize'), (doc) => resizeDoc(doc, st.w, st.h, st.preset, st.mode));
    store.emit('doc');
  } }] });
}

export function backgroundDialog() {
  const s = store.slide;
  const host = h('div');
  const draw = () => { host.innerHTML = ''; host.appendChild(backgroundSection(store.slide, { forDialog: true })); };
  draw();
  const off = store.on('change', draw);
  openDialog({ id: 'background', title: t('dlg.bgTitle'), icon: 'background', size: 'm', body: host, onClose: () => off(), buttons: [
    { label: t('i.applyAll'), left: true, icon: 'check', action: () => { store.change(t('i.applyAll'), (d) => { for (const x of d.slides) x.background = s.background ? JSON.parse(JSON.stringify(s.background)) : null; }); return false; } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
}

export function findReplace(replace) {
  const st = { find: '', repl: '', mc: false, word: false, notes: true, hits: [], idx: -1 };
  const fi = h('input', { type: 'text' }), ri = h('input', { type: 'text' });
  for (const i of [fi, ri]) i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); next(); } });
  const info = h('div', { class: 'dlg-hint' });
  const rx = () => { const src = st.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(st.word ? `\\b${src}\\b` : src, st.mc ? 'g' : 'gi'); };
  const scan = () => {
    st.find = fi.value; st.repl = ri.value; st.hits = [];
    if (!st.find) return;
    const re = rx();
    store.doc.slides.forEach((s) => {
      walkElements(s.elements, (e) => {
        const texts = e.text ? [e.text] : e.type === 'table' ? e.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
        for (const tb of texts) for (const p of tb.paragraphs) for (const r of p.runs) { const m = r.text.match(re); if (m) st.hits.push({ slide: s.id, el: e.id, n: m.length }); }
      });
      if (st.notes && s.notes && re.test(s.notes)) st.hits.push({ slide: s.id, notes: true, n: (s.notes.match(rx()) || []).length });
    });
    info.textContent = st.hits.length ? t('dlg.found', { n: st.hits.reduce((a, b) => a + b.n, 0) }) : t('dlg.notFound');
  };
  const next = () => { scan(); if (!st.hits.length) return; st.idx = (st.idx + 1) % st.hits.length; const hit = st.hits[st.idx]; store.goto(hit.slide); if (hit.el) store.select([hit.el]); };
  const replaceAll = () => {
    scan();
    if (!st.find) return;
    let n = 0;
    store.change(t('btn.replaceAll'), (doc) => {
      for (const s of doc.slides) {
        walkElements(s.elements, (e) => {
          const texts = e.text ? [e.text] : e.type === 'table' ? e.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
          for (const tb of texts) for (const p of tb.paragraphs) for (const r of p.runs) r.text = r.text.replace(rx(), () => { n++; return st.repl; });
        });
        if (st.notes && s.notes) s.notes = s.notes.replace(rx(), () => { n++; return st.repl; });
      }
    });
    info.textContent = t('dlg.replaced', { n });
  };
  const body = form(frow(t('dlg.findWhat'), fi), replace ? frow(t('dlg.replaceWith'), ri) : null,
    frow('', check(t('dlg.matchCase'), false, (v) => { st.mc = v; }), check(t('dlg.wholeWord'), false, (v) => { st.word = v; }), check(t('dlg.inNotes'), true, (v) => { st.notes = v; })), info);
  openDialog({ id: 'find', title: t('dlg.findTitle'), icon: replace ? 'replace' : 'find', size: 'm', body, buttons: [
    ...(replace ? [{ label: t('btn.replaceAll'), icon: 'replaceAll', left: true, action: () => { replaceAll(); return false; } }] : []),
    { label: t('btn.close'), value: null },
    { label: t('btn.find'), primary: true, icon: 'find', action: () => { next(); return false; } },
  ] });
}

export function chartDataDialog(el) {
  const c = JSON.parse(JSON.stringify(el.chart));
  const table = h('table', { class: 'shortcut-table', style: 'font-size:12px' });
  const draw = () => {
    table.innerHTML = '';
    const head = h('tr', {}, h('td', { html: '<b>#</b>' }), ...c.series.map((s, si) => h('td', {}, inp(s.name, (v) => { c.series[si].name = v; }))));
    table.appendChild(head);
    c.categories.forEach((cat, ri) => {
      table.appendChild(h('tr', {}, h('td', {}, inp(cat, (v) => { c.categories[ri] = v; })), ...c.series.map((s, si) => h('td', {}, inp(s.values[ri] ?? '', (v) => { c.series[si].values[ri] = v === '' ? null : Number(v); }, 'number')))));
    });
  };
  const inp = (v, on, type = 'text') => { const i = h('input', { type, value: v ?? '', style: 'width:100%;height:26px' }); i.addEventListener('change', () => on(i.value)); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };
  draw();
  const paste = h('textarea', { class: 'dlg-text', placeholder: 'Ctrl+V', style: 'min-height:60px' });
  paste.addEventListener('keydown', (e) => e.stopPropagation());
  paste.addEventListener('paste', (e) => {
    const txt = e.clipboardData.getData('text');
    const rows = txt.trim().split(/\r?\n/).map((l) => l.split(/\t|,/));
    if (rows.length < 2) return;
    e.preventDefault();
    c.series = rows[0].slice(1).map((name, i) => ({ name, values: rows.slice(1).map((r) => Number(r[i + 1]) || 0) }));
    c.categories = rows.slice(1).map((r) => r[0]);
    draw();
  });
  const body = h('div', {}, h('div', { class: 'dlg-hint', style: 'margin-bottom:6px', text: t('dlg.chartHint') }), h('div', { style: 'max-height:340px;overflow:auto' }, table),
    h('div', { class: 'ibtn-row', style: 'margin:8px 0' },
      ibtn('plus', t('dlg.addRow'), () => { c.categories.push(`${c.categories.length + 1}`); c.series.forEach((s) => s.values.push(0)); draw(); }),
      ibtn('plus', t('dlg.addCol'), () => { c.series.push({ name: `S${c.series.length + 1}`, values: c.categories.map(() => 0) }); draw(); }),
      ibtn('minus', t('dlg.delRow'), () => { if (c.categories.length > 1) { c.categories.pop(); c.series.forEach((s) => s.values.pop()); draw(); } }),
      ibtn('minus', t('dlg.delCol'), () => { if (c.series.length > 1) { c.series.pop(); draw(); } })),
    paste);
  openDialog({ id: 'chartdata', title: t('dlg.chartData'), icon: 'chart', size: 'l', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.apply'), primary: true, action: () => { ops.updateEl(el.id, t('i.editData'), (x) => { x.chart = c; }); } }] });
}

export async function setupShowDialog() { return (await import('./showDialogs.js')).setupShowDialog(); }   // package show: full Set Up Show
export async function setupShowDialogBasic() {
  const d = store.doc;
  const mons = await listMonitors();
  const mOpts = [{ value: '-1', label: t('dlg.auto') }, ...mons.map((m, i) => ({ value: String(i), label: `${i + 1}. ${m.name || 'Display'} ${m.w}×${m.h}${m.primary ? ` (${t('dlg.primary')})` : ''}` }))];
  const st = { loop: d.settings.loop, kiosk: d.settings.kiosk, presenter: d.settings.usePresenter !== false, mon: String(settings.get('showMonitor')), pmon: String(settings.get('presenterMonitor')) };
  const body = form(
    frow(t('dlg.display'), select(mOpts, st.mon, (v) => { st.mon = v; })),
    frow(t('dlg.presenterDisplay'), select(mOpts, st.pmon, (v) => { st.pmon = v; })),
    frow('', check(t('dlg.presenterOn'), st.presenter, (v) => { st.presenter = v; })),
    frow('', check(t('i.loopShow'), st.loop, (v) => { st.loop = v; })),
    frow('', check(t('i.kiosk'), st.kiosk, (v) => { st.kiosk = v; })),
    frow(t('set.laserColor'), h('input', { type: 'color', value: settings.get('laserColor'), onchange: (e) => settings.set('laserColor', e.target.value) })),
    frow(t('set.penColor'), h('input', { type: 'color', value: settings.get('penColor'), onchange: (e) => settings.set('penColor', e.target.value) })),
  );
  openDialog({ id: 'setupshow', title: t('dlg.setupTitle'), icon: 'monitor', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => {
    settings.set('showMonitor', Number(st.mon)); settings.set('presenterMonitor', Number(st.pmon));
    store.change(t('dlg.setupTitle'), (doc) => { doc.settings.loop = st.loop; doc.settings.kiosk = st.kiosk; doc.settings.usePresenter = st.presenter; });
  } }] });
}

export function insertDateTime() {
  const now = new Date();
  const fmts = [now.toLocaleDateString(getLang()), now.toLocaleDateString(getLang(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }), now.toLocaleString(getLang()), now.toISOString().slice(0, 10), now.toLocaleTimeString(getLang())];
  const g = h('div', { style: 'display:flex;flex-direction:column;gap:4px' });
  for (const f of fmts) g.appendChild(ibtn('date', f, () => { insertString(f); ctx.close(); }));
  const ctx = openDialog({ id: 'datetime', title: t('cmd.date'), icon: 'date', size: 'm', body: g, buttons: [{ label: t('btn.close'), value: null }] });
}

export function insertSlideNumber() {
  const d = store.doc;
  store.change(t('cmd.slideNumber'), (doc) => {
    for (const s of doc.slides) {
      if (s.elements.some((e) => e.placeholder === 'number')) continue;
      s.elements.push(makeElement('text', { placeholder: 'number', name: '#', x: d.size.w - 140, y: d.size.h - 50, w: 110, h: 34, text: textBody([paragraph(String(doc.slides.indexOf(s) + 1), { align: 'right' }, { size: 14, color: 'theme:text' })]) }));
    }
  });
}

export function insertWordArt() {
  const el = ops.insertText(getLang() === 'ko' ? '멋진 제목' : 'Great Title');
  ops.updateEl(el.id, t('cmd.wordart'), (x) => {
    x.w = 700; x.x = (store.doc.size.w - 700) / 2;
    for (const p of x.text.paragraphs) { p.align = 'center'; for (const r of p.runs) Object.assign(r, { size: 66, b: true, color: 'theme:accent2', shadow: true, outline: { width: 2, color: '#ffffff' }, font: 'theme:heading' }); }
  });
}

/** Insert › Equation: the equation editor (text package: editor/equationEditor.js). */
export function equationDialog() {
  return import('./equationEditor.js').then((m) => m.openEquationEditor());
}

export function propertiesDialog() {
  // package collab: the full Properties dialog (summary, custom properties, statistics)
  return import('../db/docInfo.js').then((m) => m.propertiesDialog());
}
