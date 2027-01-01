// More commands of the spreadsheet: keys of the editor that need a question (editing.js, richedit.js call them
// through the hooks here), choosing cells by what they are, names, calculation, views, linked workbooks, data
// from outside, ranges others may edit, the data form, the forecast sheet and comparing sheets.
import { cellLook } from '../office/common.js';
import { colName, cellName, rangeName, parseRange, inRange, formulaRefs, MAX_ROWS, MAX_COLS } from './refs.js';
import { columnTexts } from './editing.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { stockRows, translated } from './calcx.js';

const absolute = (ref) => ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
const bookMisc = (e) => e?.book?.sheets?.[0]?.bookMisc ?? {};
const toggleHtml = (attrs, on) => `<label class="switch-wrap"><input type="checkbox" ${attrs} ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const press = (box) => box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="ok"]')?.click();

/** A web page or file as base64 (the desktop app fetches it itself; a browser only what the site allows). */
async function fetchData(url) {
  if (globalThis.__miscWeb) return native.toBase64(new TextEncoder().encode(globalThis.__miscWeb));
  if (native.desktop) return native.invokeCommand('fetch_web_page', { url });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  return native.toBase64(new Uint8Array(await res.arrayBuffer()));
}
const utf8 = (b64) => new TextDecoder().decode(native.fromBase64(b64));

export function morePart({ app, ed, S, has, C, currentRegion, looksLikeHeader }) {
  const at = () => ed().sel.active;
  const apply = (label, ...ops) => ed().apply(label, ops);

  // ───────────────────────── choosing cells

  function choose(rects) {
    const e = ed();
    if (!rects.length) { app.notify('info', t('sheet.aud.noCells')); return; }
    e.sel.ranges = rects.slice(0, 2000);
    e.sel.active = { r: rects[0].r1, c: rects[0].c1 };
    e.sel.anchor = { ...e.sel.active };
    e.afterSelect();
  }
  async function special(kind) {
    const e = ed();
    const range = e.sel.ranges[0];
    const many = range.r2 > range.r1 || range.c2 > range.c1;
    choose(await app.core('sheet.goToSpecial', { id: e.id, sheet: S(), kind, types: [], within: kind === 'visible' && many ? range : null, r: at().r, c: at().c, all: false }));
  }
  /** Cells that differ from the active one's column (or row) in their own row (or column). */
  function differences(byRow) {
    const e = ed();
    const { r: ar, c: ac } = at();
    const out = [];
    for (const g of e.usedRanges()) for (let r = g.r1; r <= g.r2; r += 1) for (let c = g.c1; c <= g.c2; c += 1) {
      const base = byRow ? e.cell(r, ac) : e.cell(ar, c);
      if ((e.cell(r, c)?.d ?? '') !== (base?.d ?? '')) out.push({ r1: r, c1: c, r2: r, c2: c });
    }
    choose(out);
  }

  // ───────────────────────── filling

  async function fillSheets() {
    const e = ed();
    const others = [...(e.group ?? [])].filter((i) => i !== e.sheetIndex);
    if (!others.length) { app.notify('info', t('sheet.m.groupFirst')); return; }
    const v = await formDialog({ title: t('sheet.m.fillSheets'), icon: 'shFillSheets', fields: [{ id: 'what', label: t('sheet.pasteWhat'), icon: 'paste', type: 'select', value: 'all', options: ['all', 'formulas', 'formats'].map((k) => [k, t(`sheet.paste.${k}`)]) }] });
    if (!v) return;
    const g = e.range;
    const group = e.group;
    e.group = null; // the copies name their sheets themselves
    await e.apply('fill', others.map((toSheet) => ({ op: 'copy', sheet: S(), from: g, toSheet, to: { r: g.r1, c: g.c1 }, what: v.what })));
    e.group = group;
  }

  /** The texts of the first column spread over the rows so that each line fills the width of the selection. */
  function justify() {
    const e = ed();
    const g = e.range;
    const cells = [];
    for (let r = g.r1; r <= g.r2; r += 1) cells.push(e.cell(r, g.c1));
    if (cells.some((c) => c && (c.k !== 's' || String(c.i ?? '').startsWith('=')))) { app.notify('warning', t('sheet.m.justifyText')); return; }
    const st = e.activeStyle();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${st.italic ? 'italic ' : ''}${st.bold ? '700 ' : ''}${((st.size ?? 11) * 96) / 72}px "${st.font ?? 'Malgun Gothic'}"`;
    const geo = e.geo;
    const width = (geo.x(g.c2 + 1) - geo.x(g.c1)) / e.zoom - 6;
    const lines = [];
    let current = '';
    const flush = () => { if (current) lines.push(current); current = ''; };
    for (const c of cells) {
      if (!c?.d) { flush(); lines.push(''); continue; } // an empty cell parts paragraphs
      for (const word of c.d.split(/\s+/).filter(Boolean)) {
        const next = current ? `${current} ${word}` : word;
        if (current && ctx.measureText(next).width > width) { flush(); current = word; } else current = next;
      }
    }
    flush();
    while (lines.length < cells.length) lines.push('');
    const over = lines.slice(cells.length).some((x, i) => x && e.cell(g.r2 + 1 + i, g.c1)?.d);
    const go = () => apply('justify', { op: 'setMany', sheet: S(), r: g.r1, c: g.c1, rows: lines.map((x) => [/^[=+\-@'\d]/.test(x) ? `'${x}` : x]) });
    if (!over) go(); else confirmReplace().then((yes) => yes && go());
  }

  // ───────────────────────── names

  const names = () => ed()?.book.names ?? [];
  /** The names that can be used here: the sheet's own ones hide the workbook's. */
  function pasteName() {
    const e = ed();
    const list = names().filter((n) => !n.scope || n.scope === e.sheet.name);
    if (!list.length) { app.notify('info', t('sheet.m.noNames')); return; }
    const put = (text) => {
      if (e.mode === 'ready') e.beginEdit('edit', `=${text}`);
      else e.rich.insert(e.input.value ? text : `=${text}`);
    };
    showMenu([...list.map((n) => ({ label: n.name, icon: 'tag', tip: n.ref, run: () => put(n.name) })), ...(e.mode === 'ready' ? ['sep', { label: t('sheet.m.pasteNameList'), icon: 'list', run: () => apply('names', { op: 'setMany', sheet: S(), ...at(), rows: list.map((n) => [n.name, `'${n.ref.startsWith('=') ? n.ref : `=${n.ref}`}`]) }) }] : [])], app.anchor('sh.pasteName') ?? e.cellRect?.(at().r, at().c));
  }

  async function nameDialog(old = null) {
    const e = ed();
    const scopeOf = (n) => (n?.scope ? String(e.book.sheets.findIndex((s) => s.name === n.scope)) : '');
    const v = await formDialog({
      title: t(old ? 'sheet.m.editName' : 'sheet.defineName'), icon: 'shDefineName',
      fields: [
        { id: 'name', label: t('sheet.name'), icon: 'tag', value: old?.name ?? suggestName(), autofocus: true },
        { id: 'ref', label: t('sheet.reference'), icon: 'goTo', value: old?.ref ?? `${e.quotedSheet()}!${absolute(rangeName(e.range))}` },
        { id: 'scope', label: t('sheet.m.scope'), icon: 'pagesPanel', type: 'select', value: scopeOf(old), options: [['', t('sheet.book')], ...e.book.sheets.map((s, i) => [String(i), s.name])] },
        { id: 'comment', label: t('sheet.sc.comment'), icon: 'comment', value: old?.comment ?? '' },
      ],
    });
    if (!v?.name?.trim()) return;
    await apply('name', { op: 'name', name: v.name.trim(), ref: v.ref.trim().replace(/^=/, ''), at: { ...at() }, ...(v.scope === '' ? {} : { scope: Number(v.scope) }), comment: v.comment, ...(old ? { old: old.name, oldScope: old.scope ? Number(scopeOf(old)) : null } : {}) });
  }
  /** The text beside or above the selection, as a name. */
  function suggestName() {
    const e = ed();
    const g = e.range;
    const near = [g.c1 > 0 && e.cell(g.r1, g.c1 - 1), g.r1 > 0 && e.cell(g.r1 - 1, g.c1)].find((c) => c && c.k === 's');
    return near ? asName(near.d) : '';
  }
  const asName = (text) => { let s = String(text).trim().replace(/[^\w.\u00c0-\uffff]+/g, '_').replace(/^_+|_+$/g, ''); if (!s) return ''; if (/^[\d.]/.test(s) || parseRange(s) || /^r\d*c\d*$/i.test(s)) s = `_${s}`; return s; };

  async function namesDialog() {
    for (;;) {
      const e = ed();
      const list = names();
      let action = null;
      const act = (id, glyph, label) => `<button type="button" class="icon-button" ${id} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
      await bodyDialog({
        title: t('sheet.names'), glyph: 'tag', width: 680, ok: t('action.close'),
        body: `<div class="panel-search"><input type="text" data-nm-q placeholder="${escapeHtml(t('sheet.m.searchNames'))}"/></div><div class="names-list nm-list">${list.length ? list.map((n, i) => `<div class="names-row" data-nm-row="${escapeHtml(n.name.toLowerCase())}"><b title="${escapeHtml(n.comment ?? '')}">${escapeHtml(n.name)}</b><code title="${escapeHtml(n.ref)}">${escapeHtml(n.ref)}</code><span>${escapeHtml(n.scope ?? t('sheet.book'))}</span>${act(`data-nm="go:${i}"`, 'goTo', t('sheet.goTo'))}${act(`data-nm="edit:${i}"`, 'edit', t('sheet.m.editName'))}${act(`data-name-del="${escapeHtml(n.name)}" data-nm-at="${i}"`, 'trash', t('action.delete'))}</div>`).join('') : `<p class="muted">${escapeHtml(t('sheet.m.noNames'))}</p>`}</div>
          <div class="insp-buttons"><button type="button" class="insp-button" data-nm="new">${icon('shDefineName')}<span>${escapeHtml(t('sheet.defineName'))}</span></button><button type="button" class="insp-button" data-nm="selection">${icon('shNameFrom')}<span>${escapeHtml(t('sheet.m.namesFrom'))}</span></button></div>`,
        onMount: (box) => {
          box.querySelector('[data-nm-q]').addEventListener('input', (ev) => { const q = ev.target.value.trim().toLowerCase(); for (const r of box.querySelectorAll('[data-nm-row]')) r.hidden = Boolean(q) && !r.dataset.nmRow.includes(q); });
          box.addEventListener('click', (ev) => {
            const del = ev.target.closest('[data-nm-at]');
            if (del) { const n = list[Number(del.dataset.nmAt)]; apply('name', { op: 'name', name: n.name, ref: null, ...(n.scope ? { scope: e.book.sheets.findIndex((s) => s.name === n.scope) } : {}) }); del.closest('.names-row').remove(); return; }
            const b = ev.target.closest('[data-nm]');
            if (b) { action = b.dataset.nm; press(box); }
          });
        },
        read: () => true,
      });
      if (!action) return;
      const [kind, i] = action.split(':');
      if (kind === 'go') { e.goTo(list[Number(i)].ref.replace(/^=/, '')); return; }
      if (kind === 'selection') { await namesFrom(); return; }
      await nameDialog(kind === 'edit' ? list[Number(i)] : null);
    }
  }

  /** Names from the labels at the edges of the selection. */
  async function namesFrom() {
    const e = ed();
    const g = e.range.r1 === e.range.r2 && e.range.c1 === e.range.c2 ? currentRegion(e, at().r, at().c) : e.range;
    const texts = (list) => list.length > 0 && list.every((c) => c?.k === 's');
    const row = (r) => Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => e.cell(r, g.c1 + i));
    const col = (c) => Array.from({ length: g.r2 - g.r1 + 1 }, (_, i) => e.cell(g.r1 + i, c));
    const top = texts(row(g.r1).slice(1)); const left = texts(col(g.c1).slice(1));
    const v = await formDialog({
      title: t('sheet.m.namesFrom'), icon: 'shNameFrom', note: rangeName(g),
      fields: [['top', top, 'rowAbove'], ['left', left, 'colLeft'], ['bottom', false, 'rowBelow'], ['right', false, 'colRight']].map(([id, value, glyph]) => ({ id, label: t(`sheet.m.from.${id}`), icon: glyph, type: 'checkbox', value })),
    });
    if (!v) return;
    const r1 = g.r1 + (v.top ? 1 : 0); const r2 = g.r2 - (v.bottom ? 1 : 0); const c1 = g.c1 + (v.left ? 1 : 0); const c2 = g.c2 - (v.right ? 1 : 0);
    if (r1 > r2 || c1 > c2) { app.notify('warning', t('sheet.m.namesNothing')); return; }
    const ops = [];
    const add = (label, range) => { const name = label?.k === 's' ? asName(label.d) : ''; if (name) ops.push({ op: 'name', name, ref: `${e.quotedSheet()}!${absolute(rangeName(range))}` }); };
    for (let c = c1; c <= c2; c += 1) { if (v.top) add(e.cell(g.r1, c), { r1, c1: c, r2, c2: c }); if (v.bottom) add(e.cell(g.r2, c), { r1, c1: c, r2, c2: c }); }
    for (let r = r1; r <= r2; r += 1) { if (v.left) add(e.cell(r, g.c1), { r1: r, c1, r2: r, c2 }); if (v.right) add(e.cell(r, g.c2), { r1: r, c1, r2: r, c2 }); }
    if (!ops.length) { app.notify('warning', t('sheet.m.namesNothing')); return; }
    if (await e.apply('name', ops)) app.notify('success', t('sheet.m.namesMade', { n: ops.length }));
  }

  /** References in the formulas of the selection (or the sheet) become the names that mean them. */
  async function applyNames() {
    const e = ed();
    const known = new Map();
    for (const n of names()) {
      const m = /^=?(?:('(?:[^']|'')+'|[^'!]+)!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)$/i.exec(n.ref);
      if (!m || (n.scope && n.scope !== e.sheet.name)) continue;
      known.set(`${(m[1] ?? e.sheet.name).replace(/^'|'$/g, '').replace(/''/g, "'").toLowerCase()}!${rangeName(parseRange(m[2]))}`, n.name);
    }
    if (!known.size) { app.notify('info', t('sheet.m.noNames')); return; }
    const one = e.range.r1 === e.range.r2 && e.range.c1 === e.range.c2;
    const ops = [];
    e.cells[e.sheetIndex].forEach((cell) => {
      if (!String(cell.i ?? '').startsWith('=') || (!one && !e.usedRanges().some((g) => inRange(g, cell.r, cell.c)))) return;
      let text = cell.i;
      for (const ref of formulaRefs(text).reverse()) {
        const name = known.get(`${(ref.sheet ?? e.sheet.name).toLowerCase()}!${rangeName(ref.range)}`);
        if (name) text = text.slice(0, ref.start) + name + text.slice(ref.end);
      }
      if (text !== cell.i) ops.push({ op: 'set', sheet: S(), r: cell.r, c: cell.c, input: text });
    });
    if (ops.length) await e.apply('names', ops);
    app.notify(ops.length ? 'success' : 'info', t('sheet.m.namesUsed', { n: ops.length }));
  }

  // ───────────────────────── calculation

  async function calculate() {
    const e = ed();
    const delta = await app.core('sheet.calculate', { id: e.id, again: true });
    e.merge(delta);
    e.tellViews?.(delta);
    app.refresh(e, 'change');
  }
  async function calcOptions() {
    const e = ed();
    const now = { mode: 'auto', iterate: false, maxIter: 100, maxChange: 0.001, asShown: false, ...bookMisc(e).calc };
    const v = await formDialog({
      title: t('sheet.m.calcOptions'), icon: 'shCalcOptions', labelWidth: 210,
      fields: [
        { id: 'mode', label: t('sheet.m.calcMode'), icon: 'shCalculate', type: 'select', value: now.mode, options: ['auto', 'autoNoTable', 'manual'].map((k) => [k, t(`sheet.m.calc.${k}`)]) },
        { id: 'iterate', label: t('sheet.m.iterate'), icon: 'refresh', type: 'checkbox', value: now.iterate },
        { id: 'maxIter', label: t('sheet.m.maxIter'), icon: 'shCount', type: 'number', value: now.maxIter, min: 1, max: 32767, step: 1 },
        { id: 'maxChange', label: t('sheet.m.maxChange'), icon: 'shDecInc', type: 'number', value: now.maxChange, min: 0 },
        { id: 'asShown', label: t('sheet.m.asShown'), icon: 'eye', type: 'checkbox', value: now.asShown },
      ],
      note: t('sheet.m.asShownNote'),
    });
    if (!v) return;
    if (v.asShown && !now.asShown && (await confirmDialog({ title: t('sheet.m.asShown'), message: t('sheet.m.asShownAsk'), icon: 'warning' })) !== 'yes') return;
    await apply('calc', { op: 'calc', calc: { ...v, maxIter: Math.max(1, Math.round(v.maxIter)) } });
  }
  /** F9 on a part of a formula: its value takes its place. */
  async function evaluatePart() {
    const e = ed();
    const { field, start, end } = e.rich.where();
    const all = end <= start;
    const text = field.value;
    const part = all ? text.slice(1) : text.slice(start, end);
    try {
      const res = await app.core('sheet.evaluate', { id: e.id, sheet: e.editSheet ?? S(), formula: `=${part.replace(/^=/, '')}` });
      const v = res.v;
      const lit = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x.e ?? '#N/A' : typeof x === 'string' ? `"${x.replace(/"/g, '""')}"` : typeof x === 'boolean' ? String(x).toUpperCase() : String(x ?? ''));
      field.setSelectionRange(all ? 1 : start, all ? text.length : end);
      e.rich.remember(field);
      e.rich.insert(lit(v));
    } catch (error) { app.notify('warning', String(error?.message ?? error).replace(/^invalid:\s*/, '')); }
  }

  /** Data a formula asks for from outside: after one yes for the workbook it is fetched. */
  async function outside(e, wants) {
    const todo = wants.filter(([kind, key]) => !(e.asked ??= new Set()).has(`${kind}|${key}`));
    if (!todo.length) return;
    for (const [kind, key] of todo) e.asked.add(`${kind}|${key}`);
    const web = todo.filter(([kind]) => kind === 'web');
    const files = todo.filter(([kind]) => kind === 'file');
    const answers = [];
    if (web.length) {
      e.webAllowed ??= (await confirmDialog({ title: t('sheet.m.outside'), message: t('sheet.m.outsideAsk'), detail: web.map(([, key]) => key).slice(0, 8).join('\n'), yes: t('sheet.m.allow'), no: t('sheet.m.notNow'), icon: 'shMiscImportWeb' })) === 'yes';
      for (const [kind, key] of web) {
        if (!e.webAllowed || !/^https?:/i.test(key)) { answers.push({ kind, key, error: '#BLOCKED!' }); continue; }
        try { answers.push({ kind, key, text: utf8(await fetchData(key)) }); } catch { answers.push({ kind, key, error: '#VALUE!' }); }
      }
    }
    for (const [kind, key] of files) {
      if (/^https?:/i.test(key)) { try { answers.push({ kind, key, text: utf8(await fetchData(key)) }); } catch { answers.push({ kind, key, error: '#VALUE!' }); } continue; }
      app.notify('info', t('sheet.m.chooseFile', { name: key }));
      const file = await app.chooseFile(['csv', 'txt', 'tsv']);
      answers.push(file ? { kind, key, text: utf8(file.data) } : { kind, key, error: '#N/A' });
    }
    // Quotes from a public quote service when online; translations through the AI connection. What cannot be had
    // now gets no answer, so those cells keep the value they have.
    const stocks = todo.filter(([kind]) => kind === 'stock');
    if (stocks.length && (globalThis.navigator?.onLine !== false || globalThis.__calcxQuote)) {
      e.webAllowed ??= (await confirmDialog({ title: t('sheet.m.outside'), message: t('sheet.m.outsideAsk'), detail: stocks.map(([, key]) => key.split('|')[0]).slice(0, 8).join('\n'), yes: t('sheet.m.allow'), no: t('sheet.m.notNow'), icon: 'shMiscImportWeb' })) === 'yes';
      const fetchText = globalThis.__calcxQuote ? async (url) => globalThis.__calcxQuote(url) : async (url) => utf8(await fetchData(url));
      for (const [kind, key] of stocks) {
        if (!e.webAllowed) break;
        const text = await stockRows(key, fetchText).catch(() => null);
        if (text) answers.push({ kind, key, text });
      }
    }
    for (const [kind, key] of todo.filter(([k]) => k === 'translate')) {
      const text = await translated(key).catch(() => null);
      if (text) answers.push({ kind, key, text });
    }
    if (!answers.length) return;
    const delta = await app.core('sheet.outsideData', { id: e.id, answers });
    e.merge(delta);
    app.refresh(e, 'change');
  }

  // ───────────────────────── views

  const view = (patch) => apply('view', { op: 'view', sheet: S(), ...patch });
  const viewFlag = (key) => () => ed().sheet.view?.[key] !== false;
  async function namedViews() {
    const e = ed();
    const list = bookMisc(e).views ?? [];
    let action = null;
    await bodyDialog({
      title: t('sheet.m.namedViews'), glyph: 'shNamedViews', width: 520, ok: t('action.close'),
      body: `<div class="names-list">${list.map((v, i) => `<div class="names-row"><b>${escapeHtml(v.name)}</b><code>${escapeHtml(v.active ?? '')}</code><button type="button" class="icon-button" data-vw="show:${i}" title="${escapeHtml(t('sheet.sc.show'))}" aria-label="${escapeHtml(t('sheet.sc.show'))}">${icon('eye')}</button><button type="button" class="icon-button" data-vw="delete:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.m.noViews'))}</p>`}</div><div class="insp-buttons"><button type="button" class="insp-button" data-vw="add">${icon('plus')}<span>${escapeHtml(t('sheet.m.addView'))}</span></button></div>`,
      onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-vw]'); if (b) { action = b.dataset.vw; press(box); } }),
      read: () => true,
    });
    if (!action) return;
    const [kind, i] = action.split(':');
    if (kind === 'delete') { await apply('namedView', { op: 'namedView', do: 'delete', name: list[Number(i)].name }); return; }
    if (kind === 'show') {
      const one = list[Number(i)];
      if (await apply('namedView', { op: 'namedView', do: 'show', name: one.name })) { const to = e.book.sheets.findIndex((s) => s.name === one.active); if (to >= 0) e.showSheet(to); }
      return;
    }
    const v = await formDialog({ title: t('sheet.m.addView'), icon: 'shNamedViews', fields: [{ id: 'name', label: t('sheet.name'), icon: 'tag', value: '', autofocus: true }, { id: 'rows', label: t('sheet.m.viewRows'), icon: 'shHideRows', type: 'checkbox', value: true }, { id: 'page', label: t('sheet.m.viewPage'), icon: 'print', type: 'checkbox', value: true }] });
    if (v?.name?.trim()) await apply('namedView', { op: 'namedView', do: 'save', name: v.name.trim(), rows: v.rows, page: v.page });
  }
  /** As large as the selection allows. */
  function zoomToSelection() {
    const e = ed();
    const g = e.sel.ranges[0].c2 >= MAX_COLS - 1 || e.sel.ranges[0].r2 >= MAX_ROWS - 1 ? e.range : e.sel.ranges[0];
    const geo = e.geo;
    const w = (geo.x(g.c2 + 1) - geo.x(g.c1)) / e.zoom; const h = (geo.y(g.r2 + 1) - geo.y(g.r1)) / e.zoom;
    e.setZoom(Math.max(0.1, Math.min(4, Math.floor(Math.min((e.viewW - e.hw) / w, (e.viewH - e.hh) / h) * 100) / 100)));
    const now = e.geo;
    e.scrollX = now.x(g.c1); e.scroller.scrollTop = now.y(g.r1);
  }
  async function background() {
    const e = ed();
    if (e.sheet.view?.background) { await view({ background: null }); return; }
    const file = await app.choosePicture();
    if (!file) return;
    const src = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    await view({ background: src });
  }
  async function defaultSize() {
    const e = ed();
    const v = await formDialog({ title: t('sheet.m.defaultSize'), icon: 'shDefaultSize', fields: [{ id: 'colWidth', label: t('sheet.colWidth'), icon: 'shColWidth', type: 'number', value: e.sheet.defaultColWidth ?? 72, min: 1, max: 2000, unit: 'px', autofocus: true }, { id: 'rowHeight', label: t('sheet.rowHeight'), icon: 'shRowHeight', type: 'number', value: e.sheet.defaultRowHeight ?? 22, min: 1, max: 550, unit: 'px' }] });
    if (v) await apply('sheetSize', { op: 'sheetSize', sheet: S(), colWidth: v.colWidth, rowHeight: v.rowHeight });
  }
  async function statistics() {
    const e = ed();
    const s = await app.core('sheet.statistics', { id: e.id });
    const keys = ['cells', 'formulas', 'errors', 'tables', 'pivots', 'charts', 'images', 'shapes', 'comments', 'links', 'rules', 'validations'];
    const sum = (k) => s.sheets.reduce((n, x) => n + x[k], 0);
    const here = s.sheets[S()];
    await bodyDialog({
      title: t('sheet.m.statistics'), glyph: 'shStatistics', width: 520, ok: t('action.close'),
      body: `<table class="stat-table"><thead><tr><th></th><th>${escapeHtml(here.name)}</th><th>${escapeHtml(t('sheet.book'))}</th></tr></thead><tbody><tr><th>${escapeHtml(t('sheet.usedRange'))}</th><td>${escapeHtml(here.used || '—')}</td><td></td></tr><tr><th>${escapeHtml(t('sheet.sheetCount'))}</th><td></td><td>${s.sheets.length}</td></tr>${keys.map((k) => `<tr data-stat="${k}"><th>${escapeHtml(t(`sheet.m.stat.${k}`))}</th><td>${here[k].toLocaleString()}</td><td>${sum(k).toLocaleString()}</td></tr>`).join('')}<tr><th>${escapeHtml(t('sheet.names'))}</th><td></td><td>${s.names}</td></tr></tbody></table>`,
      read: () => true,
    });
  }

  // ───────────────────────── ranges others may edit on a protected sheet

  async function openRanges() {
    const e = ed();
    if (e.sheet.protection) { app.notify('warning', t('sheet.m.unprotectFirst')); return; }
    for (;;) {
      const list = ed().sheet.view?.openRanges ?? [];
      let action = null;
      await bodyDialog({
        title: t('sheet.m.openRanges'), glyph: 'shOpenRanges', width: 560, ok: t('action.close'),
        body: `<p class="muted form-note">${escapeHtml(t('sheet.m.openRangesNote'))}</p><div class="names-list">${list.map((x, i) => `<div class="names-row"><b>${escapeHtml(x.name)}</b><code>${escapeHtml(x.ranges.map(rangeName).join(', '))}</code><button type="button" class="icon-button" data-or="edit:${i}" title="${escapeHtml(t('sheet.m.edit'))}" aria-label="${escapeHtml(t('sheet.m.edit'))}">${icon('edit')}</button><button type="button" class="icon-button" data-or="delete:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('')}</div><div class="insp-buttons"><button type="button" class="insp-button" data-or="new">${icon('plus')}<span>${escapeHtml(t('sheet.m.addRange'))}</span></button></div>`,
        onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-or]'); if (b) { action = b.dataset.or; press(box); } }),
        read: () => true,
      });
      if (!action) return;
      const [kind, i] = action.split(':');
      const index = i === undefined ? null : Number(i);
      if (kind === 'delete') { await apply('openRange', { op: 'openRange', sheet: S(), index, range: null }); continue; }
      const old = index === null ? null : list[index];
      const v = await formDialog({
        title: t(old ? 'sheet.m.edit' : 'sheet.m.addRange'), icon: 'shOpenRanges',
        fields: [{ id: 'name', label: t('sheet.name'), icon: 'tag', value: old?.name ?? t('sheet.m.rangeN', { n: list.length + 1 }), autofocus: true }, { id: 'ranges', label: t('sheet.range'), icon: 'table', value: (old?.ranges ?? e.usedRanges()).map(rangeName).join(', ') }, { id: 'password', label: t('sheet.pr.password'), icon: 'lock', type: 'password', value: '', placeholder: old ? t('sheet.m.keepPassword') : '' }],
      });
      if (!v) continue;
      const ranges = v.ranges.split(/[,;\s]+/).filter(Boolean).map(parseRange);
      if (!ranges.length || ranges.some((x) => !x)) { app.notify('warning', t('sheet.m.badRange')); continue; }
      await apply('openRange', { op: 'openRange', sheet: S(), index, range: { name: v.name, ranges, ...(v.password || !old ? { password: v.password } : {}) } });
    }
  }
  /** Typing in such a range on the protected sheet: its password opens it for this session. */
  async function askRange(e, r, c) {
    const index = (e.sheet.view?.openRanges ?? []).findIndex((x) => x.ranges.some((g) => inRange(g, r, c)));
    const v = await formDialog({ title: t('sheet.m.unlockRange'), icon: 'shOpenRanges', fields: [{ id: 'password', label: t('sheet.pr.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
    if (v && (await e.apply('unlockRange', [{ op: 'unlockRange', sheet: e.sheetIndex, index, password: v.password }]))) e.beginEdit('edit');
  }

  // ───────────────────────── linked workbooks

  async function links() {
    for (;;) {
      const e = ed();
      const list = await app.core('sheet.links', { id: e.id });
      let action = null;
      await bodyDialog({
        title: t('sheet.m.links'), glyph: 'shBookLinks', width: 640, ok: t('action.close'),
        body: `<div class="names-list">${list.map((x, i) => `<div class="names-row"><b>${escapeHtml(x.book)}</b><code title="${escapeHtml(x.target)}">${escapeHtml(x.target || '—')}</code><span>${escapeHtml(t('sheet.m.linkUses', { n: x.uses }))}</span>${[['update', 'refresh', 'sheet.m.linkUpdate'], ['source', 'folderOpen', 'sheet.m.linkSource'], ['break', 'shLinkBreak', 'sheet.m.linkBreak']].map(([id, glyph, label]) => `<button type="button" class="icon-button" data-lk="${id}:${i}" title="${escapeHtml(t(label))}" aria-label="${escapeHtml(t(label))}">${icon(glyph)}</button>`).join('')}</div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.m.noLinks'))}</p>`}</div>`,
        onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-lk]'); if (b) { action = b.dataset.lk; press(box); } }),
        read: () => true,
      });
      if (!action) return;
      const [kind, i] = action.split(':');
      const one = list[Number(i)];
      if (kind === 'break') { if ((await confirmDialog({ title: t('sheet.m.linkBreak'), message: t('sheet.m.linkBreakAsk', { name: one.book }), icon: 'shLinkBreak', danger: true })) === 'yes') await apply('links', { op: 'links', book: one.book }); continue; }
      // The file is chosen again: an app in a browser has no other way to read it, and on the desktop nothing is read unasked.
      const file = await app.chooseFile(['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'csv']);
      if (!file) continue;
      try {
        const delta = await app.core('sheet.linkUpdate', { id: e.id, book: one.book, name: file.name, data: file.data, ...(kind === 'source' ? { target: file.path ?? file.name } : {}) });
        e.merge(delta);
        e.dirty = true;
        app.refresh(e, 'change');
        app.notify('success', t('sheet.m.linkDone', { name: file.name }));
      } catch (error) { app.notify('warning', String(error?.message ?? error).replace(/^invalid:\s*/, '')); }
    }
  }

  // ───────────────────────── the data form, the forecast sheet, comparing

  /** One record of the list at a time. */
  async function dataForm() {
    const e = ed();
    const g = currentRegion(e, at().r, at().c);
    if (g.r2 <= g.r1) { app.notify('info', t('sheet.m.formNeedsList')); return; }
    const cols = Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => g.c1 + i);
    const label = (c) => e.cell(g.r1, c)?.d || `${t('sheet.column')} ${colName(c)}`;
    let last = g.r2;
    let r = Math.min(last, Math.max(g.r1 + 1, at().r));
    const isNew = () => r > last;
    const nav = (id, glyph, text) => `<button type="button" class="insp-button" data-df="${id}">${icon(glyph)}<span>${escapeHtml(text)}</span></button>`;
    await bodyDialog({
      title: t('sheet.m.dataForm'), glyph: 'shDataForm', width: 560, ok: t('action.close'),
      body: `<div class="df-place" data-df-place></div><div class="df-fields">${formRows(cols.map((c) => formRow('edit', label(c), `<input type="text" data-df-col="${c}"/>`)), 170)}</div><div class="insp-buttons">${nav('prev', 'arrowUp', t('sheet.m.prev'))}${nav('next', 'arrowDown', t('sheet.m.next'))}${nav('new', 'plus', t('sheet.m.newRecord'))}${nav('delete', 'trash', t('action.delete'))}${nav('find', 'search', t('sheet.m.findRecord'))}</div><p class="muted form-note">${escapeHtml(t('sheet.m.findRecordNote'))}</p>`,
      onMount: (box) => {
        const field = (c) => box.querySelector(`[data-df-col="${c}"]`);
        let finding = false;
        const show = () => {
          finding = false;
          for (const c of cols) { const el = field(c); const cell = isNew() ? null : e.cell(r, c); el.value = cell ? cell.d ?? '' : ''; el.readOnly = !isNew() && String(cell?.i ?? '').startsWith('='); el.dataset.was = el.value; }
          box.querySelector('[data-df-place]').textContent = isNew() ? t('sheet.m.newRecord') : `${r - g.r1} / ${last - g.r1}`;
          if (!isNew()) e.select(r, at().c);
        };
        const keep = async () => {
          if (finding) return;
          const ops = cols.filter((c) => !field(c).readOnly && field(c).value !== field(c).dataset.was).map((c) => ({ op: 'set', sheet: S(), r, c, input: field(c).value }));
          if (!ops.length) return;
          if (isNew()) {
            // Formulas of the row above go on in the new record.
            for (const c of cols) if (String(e.cell(last, c)?.i ?? '').startsWith('=') && !field(c).value) ops.push({ op: 'fill', sheet: S(), from: { r1: last, c1: c, r2: last, c2: c }, to: { r1: last, c1: c, r2: r, c2: c }, as: 'copy' });
          }
          if (await e.apply('typing', ops)) last = Math.max(last, r);
        };
        const matches = (row) => cols.every((c) => {
          const want = field(c).value.trim();
          if (!want) return true;
          const cell = e.cell(row, c);
          const m = /^(<=|>=|<>|<|>|=)(.*)$/.exec(want);
          if (m && m[2] !== '' && Number.isFinite(Number(m[2])) && typeof cell?.v === 'number') { const x = cell.v; const y = Number(m[2]); return { '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y, '=': x === y, '<>': x !== y }[m[1]]; }
          return String(cell?.d ?? '').toLowerCase().startsWith((m ? m[2] : want).toLowerCase());
        });
        box.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-df]');
          if (!b) return;
          const id = b.dataset.df;
          if (id === 'find') { if (!finding) { await keep(); finding = true; for (const c of cols) { field(c).readOnly = false; field(c).value = ''; } box.querySelector('[data-df-place]').textContent = t('sheet.m.findRecord'); field(cols[0]).focus(); return; } }
          if (finding) {
            const step = id === 'prev' ? -1 : 1;
            let hit = null;
            for (let x = id === 'find' ? g.r1 + 1 : r + step; x > g.r1 && x <= last; x += step) if (matches(x)) { hit = x; break; }
            if (hit === null) { app.notify('info', t('sheet.m.noRecord')); return; }
            r = hit; show(); return;
          }
          await keep();
          if (id === 'prev') r = Math.max(g.r1 + 1, Math.min(r, last + 1) - 1);
          else if (id === 'next') r = Math.min(last + 1, r + 1);
          else if (id === 'new') r = last + 1;
          else if (id === 'delete' && !isNew() && (await e.apply('deleteCells', [{ op: 'deleteCells', sheet: S(), range: { r1: r, c1: g.c1, r2: r, c2: g.c2 }, shift: 'up' }]))) { last -= 1; r = Math.max(g.r1 + 1, Math.min(r, last)); if (last <= g.r1) r = last + 1; }
          show();
        });
        box.addEventListener('focusout', (ev) => { if (ev.target.dataset.dfCol !== undefined && !box.contains(ev.relatedTarget)) keep(); });
        show();
      },
      read: (box) => { box.querySelector('[data-df-col]')?.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); return true; },
    });
  }

  /** A new sheet with the history, the forecast behind it, its limits and a chart. */
  async function forecastSheet() {
    const e = ed();
    const g = e.range.r1 === e.range.r2 ? currentRegion(e, at().r, at().c) : e.range;
    const header = looksLikeHeader(e, g);
    const r1 = g.r1 + (header ? 1 : 0);
    const n = g.r2 - r1 + 1;
    if (g.c2 - g.c1 < 1 || n < 4 || e.cell(r1, g.c1)?.k !== 'n' || e.cell(r1, g.c1 + 1)?.k !== 'n') { app.notify('warning', t('sheet.m.forecastNeeds')); return; }
    const v = await formDialog({
      title: t('sheet.m.forecast'), icon: 'shForecast', note: rangeName(g),
      fields: [
        { id: 'steps', label: t('sheet.m.fcSteps'), icon: 'shAnaFillSeries', type: 'number', value: Math.max(1, Math.round(n / 4)), min: 1, max: 1000, step: 1, autofocus: true },
        { id: 'level', label: t('sheet.m.fcLevel'), icon: 'percent', type: 'number', value: 95, min: 1, max: 99, step: 1, unit: '%' },
        { id: 'season', label: t('sheet.m.fcSeason'), icon: 'refresh', type: 'number', value: 1, min: 0, max: 8760, step: 1 },
        { id: 'chart', label: t('sheet.m.fcChart'), icon: 'chartIcon', type: 'select', value: 'line', options: [['line', t('chart.kind.line')], ['column', t('chart.kind.column')]] },
      ],
    });
    if (!v) return;
    const steps = Math.max(1, Math.round(v.steps));
    const x = (i) => e.cell(r1 + i, g.c1).v;
    const step = (x(n - 1) - x(0)) / (n - 1);
    // Months and years are no equal steps: their dates go on by the calendar.
    const day = (k) => new Date(Math.round((k - 25569) * 86400000));
    const monthly = step >= 28 && step <= 31 && day(x(0)).getUTCDate() === day(x(n - 1)).getUTCDate();
    const src = (c) => `${e.quotedSheet()}!${absolute(rangeName({ r1, c1: c, r2: g.r2, c2: c }))}`;
    const sheet = S() + 1;
    const title = (c, usual) => (header ? e.cell(g.r1, c)?.d : '') || usual;
    const rows = [[title(g.c1, t('sheet.m.fcTime')), title(g.c1 + 1, t('sheet.m.fcValues')), t('sheet.m.fcForecast'), t('sheet.m.fcLow'), t('sheet.m.fcHigh')]];
    for (let i = 0; i < n; i += 1) { const own = `=${e.quotedSheet()}!${cellName(r1 + i, g.c1)}`; const y = `=${e.quotedSheet()}!${cellName(r1 + i, g.c1 + 1)}`; const end = i === n - 1 ? `=B${i + 2}` : ''; rows.push([own, y, end, end, end]); }
    const level = Math.min(0.99, Math.max(0.01, v.level / 100));
    for (let k = 0; k < steps; k += 1) {
      const row = n + 2 + k;
      const when = monthly ? `=EDATE(A${n + 1},${k + 1})` : `=A${row - 1}+${step}`;
      const args = `${src(g.c1 + 1)},${src(g.c1)},${Math.round(v.season)}`;
      const gap = `FORECAST.ETS.CONFINT(A${row},${src(g.c1 + 1)},${src(g.c1)},${level},${Math.round(v.season)})`;
      rows.push([when, '', `=FORECAST.ETS(A${row},${args})`, `=C${row}-${gap}`, `=C${row}+${gap}`]);
    }
    const fmt = e.style(e.cell(r1, g.c1)).numFmt ?? null;
    const id = `c${Date.now().toString(36)}`;
    const ok = await e.apply('forecast', [
      { op: 'addSheet', at: sheet },
      { op: 'setMany', sheet, r: 0, c: 0, rows },
      { op: 'style', sheet, ranges: [{ r1: 0, c1: 0, r2: 0, c2: 4 }], patch: { bold: true } },
      { op: 'style', sheet, ranges: [{ r1: 1, c1: 0, r2: rows.length - 1, c2: 0 }], patch: { numFmt: fmt } },
      { op: 'style', sheet, ranges: [{ r1: 1, c1: 1, r2: rows.length - 1, c2: 4 }], patch: { numFmt: e.style(e.cell(r1, g.c1 + 1)).numFmt ?? '#,##0.00' } },
      { op: 'autoFit', sheet, cols: [0, 1, 2, 3, 4] },
      { op: 'chart', sheet, id, chart: { id, type: v.chart, title: t('sheet.m.forecast'), data: `A1:E${rows.length}`, seriesInRows: false, headers: true, legend: 'bottom', x: 480, y: 20, w: 560, h: 320 } },
    ]);
    if (ok) e.showSheet(sheet);
  }

  /** Cells that differ between this sheet and another: a list on a new sheet, or the cells selected. */
  async function compare() {
    const e = ed();
    const others = e.book.sheets.map((s, i) => [String(i), s.name]).filter(([i]) => Number(i) !== S());
    const v = await formDialog({
      title: t('sheet.m.compare'), icon: 'shCompare',
      fields: [
        { id: 'with', label: t('sheet.m.compareWith'), icon: 'pagesPanel', type: 'select', value: others[0]?.[0] ?? 'file', options: [...others, ['file', `${t('sheet.m.compareFile')}…`]] },
        { id: 'what', label: t('sheet.m.compareWhat'), icon: 'shFunction', type: 'select', value: 'values', options: [['values', t('sheet.paste.values')], ['formulas', t('sheet.paste.formulas')]] },
        { id: 'how', label: t('sheet.m.compareHow'), icon: 'list', type: 'select', value: 'list', options: [['list', t('sheet.m.compareList')], ['select', t('sheet.m.compareSelect')]] },
      ],
    });
    if (!v) return;
    const said = (c) => (v.what === 'formulas' && c?.i !== undefined ? String(c.i) : c?.d ?? '');
    const other = new Map();
    let otherName;
    if (v.with === 'file') {
      const file = await app.chooseFile(['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'csv']);
      if (!file) return;
      const book = await app.core('sheet.open', { data: file.data, name: file.name });
      try {
        const s = book.sheets.find((x) => x.name === e.sheet.name) ?? book.sheets[0];
        for (const c of s.cells ?? []) other.set(`${c.r},${c.c}`, said(c));
        otherName = `${file.name} · ${s.name}`;
      } finally { await app.core('sheet.close', { id: book.id }); }
    } else { const i = Number(v.with); e.cells[i].forEach((c) => other.set(`${c.r},${c.c}`, said(c))); otherName = e.book.sheets[i].name; }
    const mine = new Map();
    e.cells[S()].forEach((c) => mine.set(`${c.r},${c.c}`, said(c)));
    const diff = [...new Set([...mine.keys(), ...other.keys()])].filter((k) => (mine.get(k) ?? '') !== (other.get(k) ?? '')).map((k) => k.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (!diff.length) { app.notify('success', t('sheet.m.compareSame')); return; }
    app.notify('info', t('sheet.m.compareCount', { n: diff.length }));
    if (v.how === 'select') { choose(diff.map(([r, c]) => ({ r1: r, c1: c, r2: r, c2: c }))); return; }
    const text = (s) => (s === undefined || s === '' ? '' : /^[=+\-@'\d]/.test(s) && !/^-?[\d.,]+$/.test(s) ? `'${s}` : s);
    const rows = [[t('sheet.cell'), e.sheet.name, otherName], ...diff.slice(0, 20000).map(([r, c]) => [cellName(r, c), text(mine.get(`${r},${c}`)), text(other.get(`${r},${c}`))])];
    const sheet = S() + 1;
    if (await e.apply('compare', [{ op: 'addSheet', at: sheet }, { op: 'setMany', sheet, r: 0, c: 0, rows }, { op: 'style', sheet, ranges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }], patch: { bold: true } }, { op: 'autoFit', sheet, cols: [0, 1, 2] }])) e.showSheet(sheet);
  }

  // ───────────────────────── text to columns, step by step on one page

  async function textToColumns() {
    const e = ed();
    const g = { ...e.range, c2: e.range.c1 };
    const sample = [];
    for (let r = g.r1; r <= g.r2 && sample.length < 8; r += 1) { const d = e.cell(r, g.c1)?.d; if (d) sample.push(String(d).replace(/[\r\n]+/g, ' ')); }
    if (!sample.length) { app.notify('info', t('sheet.aud.noCells')); return; }
    const marks = [['\t', 'tab'], [',', 'comma'], [';', 'semicolon'], [' ', 'space']];
    // What stands in most of the lines is likely the mark.
    const likely = [...marks].map(([m]) => [m, sample.filter((s) => s.includes(m)).length]).sort((a, b) => b[1] - a[1])[0];
    let types = [];
    let breaks = [];
    const usual = [...sample[0]].reduce((list, ch, i, all) => (i && ch !== ' ' && all[i - 1] === ' ' ? [...list, i] : list), []);
    const TYPES = ['general', 'text', 'date:YMD', 'date:MDY', 'date:DMY', 'skip'];
    const v = await bodyDialog({
      title: t('sheet.textToColumns'), glyph: 'columns', width: 680,
      body: `${formRows([
        formRow('table', t('sheet.range'), `<code>${rangeName(g)}</code>`),
        formRow('columns', t('sheet.m.tcHow'), `<select data-tc="how">${opt('mark', t('sheet.m.tcMark'), 'mark')}${opt('width', t('sheet.m.tcWidth'), 'mark')}</select>`),
        formRow('columns', t('sheet.delimiter'), `<span class="check-list">${marks.map(([m, id]) => `<label class="check-chip"><input type="checkbox" data-tc-mark="${id}" ${likely[1] && likely[0] === m ? 'checked' : ''}/>${escapeHtml(t(`sheet.delim.${id}`))}</label>`).join('')}<input type="text" data-tc="delimiter" maxlength="4" value="${likely[1] ? '' : '|'}" aria-label="${escapeHtml(t('sheet.m.tcOther'))}" placeholder="${escapeHtml(t('sheet.m.tcOther'))}"/></span>`),
        formRow('shMergeOnly', t('sheet.m.tcMerge'), toggleHtml('data-tc="merge"', false)),
        formRow('textTool', t('sheet.m.tcQuote'), `<select data-tc="quote">${opt('"', '"', '"')}${opt("'", "'", '"')}${opt('', t('sheet.none'), '"')}</select>`),
        formRow('goTo', t('sheet.m.tcTo'), `<input type="text" data-tc="to" value="${cellName(g.r1, g.c1)}"/>`),
      ], 170)}<p class="muted form-note" data-tc-note></p><div class="tc-preview" data-tc-preview></div>`,
      onMount: (box) => {
        const get = (k) => box.querySelector(`[data-tc="${k}"]`);
        const draw = async () => {
          const how = get('how').value;
          for (const k of ['delimiter', 'merge', 'quote']) get(k).closest('.row').hidden = how === 'width';
          box.querySelector('[data-tc-note]').textContent = t(how === 'width' ? 'sheet.m.tcWidthNote' : 'sheet.m.tcNote');
          const host = box.querySelector('[data-tc-preview]');
          if (how === 'width') {
            const len = Math.min(200, Math.max(...sample.map((s) => s.length)));
            host.innerHTML = `<div class="tc-fixed">${sample.map((s) => `<div>${Array.from({ length: len }, (_, i) => `<span data-tc-at="${i}" class="${breaks.includes(i) ? 'cut' : ''}">${escapeHtml(s[i] ?? ' ')}</span>`).join('')}</div>`).join('')}</div>${typeRow(breaks.length + 1)}`;
            return;
          }
          const rows = (await app.core('sheet.parseText', { data: native.toBase64(new TextEncoder().encode(sample.join('\n'))), encoding: 'utf-8', delimiters: delimsOf(box) || '\u0001', qualifier: get('quote').value, merge: get('merge').checked }).catch(() => ({ rows: [] }))).rows ?? [];
          const n = Math.max(1, ...rows.map((r) => r.length));
          host.innerHTML = `<table><thead><tr>${Array.from({ length: n }, (_, i) => `<th>${typeSelect(i)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${Array.from({ length: n }, (_, i) => `<td>${escapeHtml(String(r[i] ?? '').replace(/^'/, ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        };
        const typeSelect = (i) => `<select data-tc-type="${i}" aria-label="${escapeHtml(t('sheet.m.tcType', { n: i + 1 }))}">${TYPES.map((k) => opt(k, t(`sheet.m.type.${k.replace(':', '')}`), types[i] ?? 'general')).join('')}</select>`;
        const typeRow = (n) => `<div class="tc-types">${Array.from({ length: n }, (_, i) => typeSelect(i)).join('')}</div>`;
        breaks = usual;
        box.addEventListener('change', (ev) => { if (ev.target.dataset.tcType !== undefined) types[Number(ev.target.dataset.tcType)] = ev.target.value; else draw(); });
        box.addEventListener('input', (ev) => { if (ev.target.dataset.tc === 'delimiter') draw(); });
        box.addEventListener('click', (ev) => { const s = ev.target.closest('[data-tc-at]'); if (!s) return; const i = Number(s.dataset.tcAt); if (!i) return; breaks = breaks.includes(i) ? breaks.filter((b) => b !== i) : [...breaks, i].sort((a, b) => a - b); draw(); });
        draw();
      },
      read: (box) => {
        const get = (k) => box.querySelector(`[data-tc="${k}"]`);
        const to = parseRange(get('to').value);
        if (!to) { app.notify('warning', t('sheet.m.badRange')); return null; }
        const list = Array.from({ length: types.length }, (_, i) => types[i] ?? 'general');
        const base = { range: g, types: list, to: { r: to.r1, c: to.c1 } };
        if (get('how').value === 'width') return { ...base, breaks };
        const delimiters = delimsOf(box);
        if (!delimiters) { app.notify('warning', t('sheet.m.tcNoMark')); return null; }
        return { ...base, delimiters, merge: get('merge').checked, ...(get('quote').value ? { qualifier: get('quote').value } : {}) };
      },
    });
    function delimsOf(box) { return marks.filter(([, id]) => box.querySelector(`[data-tc-mark="${id}"]`).checked).map(([m]) => m).join('') + box.querySelector('[data-tc="delimiter"]').value; }
    if (v) await apply('textToColumns', { op: 'textToColumns', sheet: S(), ...v });
  }

  // ───────────────────────── paste special

  const KINDS = ['all', 'formulas', 'formulasFormats', 'values', 'valuesFormats', 'valuesStyles', 'formats', 'noBorders', 'widths', 'allWidths', 'comments', 'validation'];
  async function pasteSpecial() {
    const e = ed();
    const own = Boolean(e.clip);
    const v = await bodyDialog({
      title: t('sheet.pasteSpecial'), glyph: 'shPasteSpecial', width: 480,
      extraButtons: own && !e.clip.cut ? [{ id: 'link', label: t('sheet.m.pasteLink'), icon: 'link' }] : [],
      body: formRows([
        formRow('paste', t('sheet.pasteWhat'), `<select data-ps="what">${(own ? KINDS : ['all', 'values', 'formulas', 'formats', 'noBorders', 'widths']).map((id) => opt(id, t(`sheet.paste.${id}`), 'all')).join('')}</select>`),
        ...(own ? [formRow('shCalculate', t('sheet.m.pasteMath'), `<select data-ps="math">${opt('', t('sheet.none'), '')}${['add', 'subtract', 'multiply', 'divide'].map((k) => opt(k, t(`sheet.m.math.${k}`), '')).join('')}</select>`)] : []),
        formRow('shTranspose', t('sheet.transpose'), toggleHtml('data-ps="transpose"', false)),
        ...(own ? [formRow('shSkipBlanks', t('sheet.skipBlanks'), toggleHtml('data-ps="skip"', false)), formRow('eye', t('sheet.m.visibleOnly'), toggleHtml('data-ps="visible"', false))] : []),
      ]),
      onMount: (box) => box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="link"]')?.addEventListener('click', () => paste({ what: 'all', link: true })),
      read: (box) => { const get = (k) => box.querySelector(`[data-ps="${k}"]`); return { what: get('what').value, transpose: get('transpose').checked, skipBlanks: get('skip')?.checked ?? false, visible: get('visible')?.checked ?? false, ...(get('math')?.value ? { math: get('math').value } : {}) }; },
    });
    async function paste(how) {
      const { clip } = e;
      const to = e.range;
      if (await e.apply('pasteSpecial', [{ op: 'copy', sheet: clip.sheet, from: clip.ranges ?? clip.range, toSheet: S(), to: { r: to.r1, c: to.c1, r2: to.r2, c2: to.c2 }, cut: false, ...how }])) { e.selectRange(e.pastedRange(clip, to, how.transpose)); }
    }
    if (!v) return;
    if (own) await paste(v); else e.pasteText(await app.readText(), '', v.what, v.transpose);
  }

  // ───────────────────────── hyperlinks

  async function linkDialog() {
    const e = ed();
    const { r, c } = at();
    const cell = e.cell(r, c);
    const link = cell?.link ?? '';
    const kind = link.startsWith('#') ? 'place' : /^mailto:/i.test(link) ? 'mail' : 'web';
    const mail = /^mailto:([^?]*)(?:\?subject=(.*))?$/i.exec(link);
    const places = [...e.book.sheets.map((s) => `${e.quotedSheet(s.name)}!A1`), ...names().map((n) => n.name)];
    const v = await formDialog({
      title: t('sheet.link'), icon: 'link', tab: kind,
      fields: [
        { type: 'tab', id: 'web', label: t('sheet.m.linkWeb'), icon: 'link' },
        { id: 'url', label: t('sheet.linkAddress'), icon: 'link', value: kind === 'web' ? link || 'https://' : 'https://', autofocus: true },
        { id: 'text', label: t('sheet.linkText'), icon: 'textTool', value: cell?.d ?? '' },
        { type: 'tab', id: 'place', label: t('sheet.m.linkPlace'), icon: 'goTo' },
        { id: 'place', label: t('sheet.reference'), icon: 'goTo', value: kind === 'place' ? decodeURIComponent(link.slice(1)) : '', placeholder: 'Sheet2!A1' },
        { id: 'pick', label: t('sheet.m.linkPick'), icon: 'pagesPanel', type: 'select', value: '', options: [['', t('sheet.none')], ...places.map((p) => [p, p])] },
        { type: 'tab', id: 'mail', label: t('sheet.m.linkMail'), icon: 'envelope' },
        { id: 'mailTo', label: t('sheet.m.mailTo'), icon: 'envelope', value: mail ? mail[1] : '' },
        { id: 'subject', label: t('sheet.m.mailSubject'), icon: 'textTool', value: mail?.[2] ? decodeURIComponent(mail[2]) : '' },
      ],
    });
    if (!v) return;
    const place = (v.place ?? '').trim() || v.pick;
    const web = (v.url ?? '').trim();
    const webGiven = web && web !== 'https://';
    const before = { web: kind === 'web' ? link : '', place: kind === 'place' ? decodeURIComponent(link.slice(1)) : '', mail: mail ? mail[1] : '' };
    // The page that was changed is the one meant.
    const url = (v.mailTo ?? '').trim() && v.mailTo.trim() !== before.mail ? `mailto:${v.mailTo.trim()}${v.subject ? `?subject=${encodeURIComponent(v.subject)}` : ''}`
      : place && place !== before.place ? `#${place}`
        : webGiven && web !== before.web ? web
          : webGiven && kind === 'web' ? web : kind === 'place' && place ? `#${place}` : kind === 'mail' && v.mailTo?.trim() ? `mailto:${v.mailTo.trim()}${v.subject ? `?subject=${encodeURIComponent(v.subject)}` : ''}` : null;
    const ops = [{ op: 'link', sheet: S(), r, c, url }];
    if (v.text && v.text !== cell?.d) ops.unshift({ op: 'set', sheet: S(), r, c, input: v.text });
    else if (!cell?.d && url) ops.unshift({ op: 'set', sheet: S(), r, c, input: url.replace(/^(#|mailto:)/, '').replace(/\?subject=.*$/, '') });
    e.apply('link', ops);
  }
  function openCellLink(e, link) {
    if (link.startsWith('#')) e.goTo(decodeURIComponent(link.slice(1)));
    else app.openLink(link);
  }

  // ───────────────────────── questions and menus of the editor

  const confirmReplace = async () => (await confirmDialog({ title: t('sheet.m.replaceTitle'), message: t('sheet.m.replaceAsk'), icon: 'paste' })) === 'yes';
  async function askShift() {
    const v = await formDialog({ title: t('sheet.m.insertCopied'), icon: 'shInsertCopied', fields: [{ id: 'shift', label: t('sheet.shift'), icon: 'shInsertCells', type: 'select', value: 'down', options: [['down', t('sheet.shiftDown')], ['right', t('sheet.shiftRight')]] }] });
    return v?.shift ?? null;
  }
  /** A value its validation does not like: 'yes' (keep it all the same), 'no' (edit it again) or 'cancel'. */
  async function askInvalid({ style, title, text }) {
    const info = style === 'information';
    return confirmDialog({ title: title || t('sheet.validation'), message: text || t('sheet.invalidMessage'), detail: style === 'stop' ? '' : t('sheet.m.keepAnyway'), icon: info ? 'info' : 'warning', yes: style === 'stop' ? t('sheet.m.retry') : t('sheet.m.keepValue'), no: style === 'stop' ? t('action.cancel') : t('sheet.m.retry') })
      .then((a) => (style === 'stop' ? (a === 'yes' ? 'no' : 'cancel') : a));
  }
  /** The menu of a text being typed, in the cell or in the formula bar. */
  function editMenu(e, point, { selected, formula, bar, plain }) {
const usual = plain.filter((id) => selected || !['cut', 'copy'].includes(id));
    if (formula) { app.contextMenu(app.menuItems(selected ? [...bar, 'sep', ...plain] : usual), point); return; }
    app.contextMenu(app.menuItems([...usual.filter((id) => id !== 'sh.textColor'), 'hanja']), point, { look: cellLook(app, e), tools: app.menuItems(bar) });
  }
  /** The list of a validated cell, or the texts of its column. */
  async function pickList() {
    const e = ed();
    const { r, c } = at();
    const own = await app.core('sheet.listItems', { id: e.id, sheet: S(), r, c });
    const list = own ?? columnTexts(e, r, c).sort((a, b) => a.localeCompare(b));
    if (!list.length) { app.notify('info', t('sheet.m.noList')); return; }
    const box = e.cellRect(r, c);
    const now = e.cell(r, c)?.d;
    showMenu(list.slice(0, 500).map((value) => ({ label: value, icon: 'check', checked: value === now ? true : undefined, run: () => e.apply('typing', [{ op: 'set', sheet: S(), r, c, input: own || !/^[=+\-@'\d]/.test(value) ? value : `'${value}` }]) })), e.below(box, e.rtl ? box.x + box.w : box.x));
  }
  /** Ctrl+Enter's neighbour for dragged copies: room first, then the copied cells. */
  const insertCopied = () => ed().insertCopied();
  const toggleVert = (way) => () => { const e = ed(); e.styleSelection('font', { vert: e.activeStyle().vert === way ? null : way }); };
  const vertIs = (way) => () => has() && ed().activeStyle().vert === way;
  const typing = () => has() && ed().mode !== 'ready';
  const inFormula = () => typing() && ed().input.value.startsWith('=');

  const commands = {
    'sh.superscript': C('cmd.superscript', 'superscript', toggleVert('super'), { checked: vertIs('super') }),
    'sh.subscript': C('cmd.subscript', 'subscript', toggleVert('sub'), { checked: vertIs('sub') }),
    'sh.absoluteRef': C('sheet.m.absoluteRef', 'shAbsoluteRef', () => { const e = ed(); const { field, end } = e.rich.where(); field.focus(); field.setSelectionRange(end, end); e.cycleAbsolute(field); }, { key: 'F4', enabled: inFormula }),
    'sh.evaluatePart': C('sheet.m.evaluatePart', 'shEvaluatePart', () => evaluatePart(), { key: 'F9', enabled: inFormula }),
    'sh.pasteName': C('sheet.m.pasteName', 'shPasteName', () => pasteName(), { key: 'F3' }),
    'sh.namesFrom': C('sheet.m.namesFrom', 'shNameFrom', () => namesFrom(), { key: 'Ctrl+Shift+F3' }),
    'sh.applyNames': C('sheet.m.applyNames', 'shApplyNames', () => applyNames()),
    'sh.calculate': C('sheet.m.calculate', 'shCalculate', () => calculate(), { key: 'F9' }),
    'sh.calcOptions': C('sheet.m.calcOptions', 'shCalcOptions', () => calcOptions()),
    'sh.pickList': C('sheet.pickFromList', 'shPickList', () => pickList(), { key: 'Alt+ArrowDown' }),
    'sh.selectVisible': C('sheet.m.selectVisible', 'shSelectVisible', () => special('visible'), { key: 'Alt+;' }),
    'sh.selectRegion': C('sheet.m.selectRegion', 'shSelectRegion', () => special('currentRegion'), { key: 'Ctrl+Shift+8' }),
    'sh.selectPrecedents': C('sheet.m.selectPrecedents', 'shSelectPrecedents', () => special('precedents'), { key: 'Ctrl+[' }),
    'sh.selectDependents': C('sheet.m.selectDependents', 'shSelectDependents', () => special('dependents'), { key: 'Ctrl+]' }),
    'sh.selectRowDiffs': C('sheet.m.selectRowDiffs', 'shSelectRowDiffs', () => differences(true), { key: 'Ctrl+\\' }),
    'sh.selectColDiffs': C('sheet.m.selectColDiffs', 'shSelectColDiffs', () => differences(false)),
    'sh.fillUp': C('sheet.m.fillUp', 'shFillUp', () => ed().fillDirection('up')),
    'sh.fillLeft': C('sheet.m.fillLeft', 'shFillLeft', () => ed().fillDirection('left')),
    'sh.fillSheets': C('sheet.m.fillSheets', 'shFillSheets', () => fillSheets()),
    'sh.fillJustify': C('sheet.m.fillJustify', 'shFillJustify', () => justify()),
    'sh.insertCopied': C('sheet.m.insertCopied', 'shInsertCopied', () => insertCopied(), { enabled: () => has() && Boolean(ed().clip) && !ed().clip.ranges }),
    'sh.pasteValues': C('sheet.m.pasteValues', 'shPasteValues', async () => { const e = ed(); e.pasteText(await app.readText(), '', 'values', false); }, { key: 'Ctrl+Shift+V' }),
    'sh.toValues': C('sheet.m.toValues', 'shToValues', () => apply('values', { op: 'values', sheet: S(), ranges: ed().usedRanges() })),
    'sh.headings': C('sheet.m.headings', 'shHeadings', () => view({ headings: !viewFlag('headings')() }), { checked: () => has() && viewFlag('headings')() }),
    'sh.zeros': C('sheet.m.zeros', 'shZeros', () => view({ zeros: !viewFlag('zeros')() }), { checked: () => has() && viewFlag('zeros')() }),
    'sh.sheetRtl': C('sheet.m.sheetRtl', 'shSheetRtl', () => view({ rtl: !ed().rtl }), { enabled: () => has() && !ed().chartSheet, checked: () => has() && Boolean(ed().rtl) }),
    'sh.r1c1': C('sheet.m.r1c1', 'shR1C1', async () => { const e = ed(); if (await apply('refStyle', { op: 'refStyle', r1c1: !e.r1c1 })) { e.syncBar(); e.draw(); } }, { checked: () => has() && ed().r1c1 }),
    'sh.formulaBar': C('sheet.formulaBar', 'shFormulaBar', () => { const el = ed().el.querySelector('.sheet-formula'); el.hidden = !el.hidden; ed().refreshSize(); }, { checked: () => has() && !ed().el.querySelector('.sheet-formula').hidden }),
    'sh.namedViews': C('sheet.m.namedViews', 'shNamedViews', () => namedViews()),
    'sh.zoomSelection': C('sheet.m.zoomSelection', 'shZoomSelection', () => zoomToSelection()),
    'sh.background': C('sheet.m.background', 'shBackground', () => background(), { checked: () => has() && Boolean(ed().sheet.view?.background) }),
    'sh.defaultSize': C('sheet.m.defaultSize', 'shDefaultSize', () => defaultSize()),
    'sh.statistics': C('sheet.m.statistics', 'shStatistics', () => statistics()),
    'sh.openRanges': C('sheet.m.openRanges', 'shOpenRanges', () => openRanges()),
    'sh.autoOutline': C('sheet.m.autoOutline', 'shAutoOutline', () => apply('autoOutline', { op: 'autoOutline', sheet: S() })),
    'sh.bookLinks': C('sheet.m.links', 'shBookLinks', () => links()),
    'sh.dataForm': C('sheet.m.dataForm', 'shDataForm', () => dataForm()),
    'sh.forecast': C('sheet.m.forecast', 'shForecast', () => forecastSheet()),
    'sh.compareSheets': C('sheet.m.compare', 'shCompare', () => compare()),
  };
  return { commands, nameDialog, namesDialog, linkDialog, pasteSpecial, textToColumns, openCellLink, hooks: { editMenu, confirmReplace, askShift, askInvalid, askRange, openCellLink, outside } };
}
