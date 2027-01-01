// Merging scenarios and the scenario pivot report, custom table and pivot styles (new, change, copy,
// delete, default), and phonetic guides (edit, show, settings). The core keeps them
// (crates/sheetcore/src/calcx.rs); this file asks and paints the guides over the cells.

import { cellName } from './refs.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

const L = (k, v) => t(`sheet.cx.${k}`, v);
const BOOKS = ['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'fods', 'json', 'odocx'];

/** The parts of a custom table style, in the order the dialog lists them. */
export const TABLE_PARTS = ['wholeTable', 'headerRow', 'totalRow', 'firstColumn', 'lastColumn', 'firstRowStripe', 'secondRowStripe', 'firstColumnStripe', 'secondColumnStripe'];
export const PIVOT_PARTS = ['wholeTable', 'headerRow', 'firstColumn', 'firstRowStripe', 'firstColumnStripe', 'firstSubtotalRow', 'totalRow'];
/** Painting order (later parts win), as the core paints them. */
const ORDER = ['wholeTable', 'firstColumnStripe', 'secondColumnStripe', 'firstRowStripe', 'secondRowStripe', 'lastColumn', 'firstColumn', 'headerRow', 'totalRow'];

/** What a custom table style gives cell (r, c) of a table: { fill, color, bold, italic }. */
export function customCellLook(tb, elements, r, c) {
  const parts = ['wholeTable'];
  const r1 = tb.range.r1 + (tb.header ? 1 : 0);
  const r2 = tb.range.r2 - (tb.totals ? 1 : 0);
  if (tb.header && r === tb.range.r1) parts.push('headerRow');
  else if (tb.totals && r === tb.range.r2) parts.push('totalRow');
  else if (r2 >= r1) {
    const ri = r - r1; const ci = c - tb.range.c1;
    if (tb.bandedCols) parts.push(ci % 2 === 0 ? 'firstColumnStripe' : 'secondColumnStripe');
    if (tb.bandedRows) parts.push(ri % 2 === 0 ? 'firstRowStripe' : 'secondRowStripe');
    if (tb.lastCol && c === tb.range.c2) parts.push('lastColumn');
    if (tb.firstCol && c === tb.range.c1) parts.push('firstColumn');
  }
  const out = { fill: null, color: null, bold: false, italic: false };
  for (const k of ORDER.filter((x) => parts.includes(x))) {
    const e = elements?.[k];
    if (!e) continue;
    if (e.fill) out.fill = e.fill;
    if (e.color) out.color = e.color;
    out.bold ||= Boolean(e.bold);
    out.italic ||= Boolean(e.italic);
  }
  return out;
}

// ───────────────────────── phonetic guides on the sheet

/** The guide of a cell that still has the text it was made for. */
export function phoneticAt(sheet, cell, r, c) {
  const p = (sheet?.phonetic?.cells ?? []).find((x) => x.r === r && x.c === c);
  return p && cell && String(cell.v ?? '') === p.base ? p : null;
}

const toKana = (text, kind) => {
  if (kind === 'hiragana') return text.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  if (kind === 'fullKatakana' || kind === 'halfKatakana') return text.replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
  return text;
};

/** The reading shown over a cell: the runs one after another. */
export const readingOf = (p, kind) => p.runs.slice().sort((a, b) => a.from - b.from).map((x) => toKana(x.text, kind)).join('');

/** Paints the shown guides in the top part of their cells (called after the cells' text). */
export function paintPhonetics(e, ctx, first, last, at) {
  const ph = e.sheet?.phonetic;
  if (!ph?.cells?.length) return;
  const g = e.geo;
  const set = ph.settings ?? {};
  const zoom = e.zoom ?? 1;
  const size = Math.max(5, (set.size ?? 6) * (96 / 72) * zoom);
  for (const p of ph.cells) {
    if (!p.show || p.r < first.r || p.r > last.r || p.c < first.c || p.c > last.c) continue;
    const cell = e.cell(p.r, p.c);
    if (!phoneticAt(e.sheet, cell, p.r, p.c)) continue;
    const w = g.w(p.c); const h = g.h(p.r);
    if (!w || !h) continue;
    const q = at(g.x(p.c), g.y(p.r));
    const text = readingOf(p, set.kind ?? 'fullKatakana');
    ctx.save();
    ctx.beginPath(); ctx.rect(q.x, q.y, w, h); ctx.clip();
    ctx.font = `${size.toFixed(1)}px ${set.font ? `"${set.font}", ` : ''}"Segoe UI", sans-serif`;
    ctx.fillStyle = set.color ?? '#404040';
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(text).width;
    const pad = 3 * zoom;
    const x = set.align === 'center' ? q.x + (w - tw) / 2 : q.x + pad;
    if (set.align === 'distributed' && text.length > 1 && tw < w - 2 * pad) {
      const step = (w - 2 * pad - tw) / (text.length - 1);
      let xx = q.x + pad;
      for (const ch of text) { ctx.fillText(ch, xx, q.y + 1); xx += ctx.measureText(ch).width + step; }
    } else ctx.fillText(text, x, q.y + 1);
    ctx.restore();
  }
}

// ───────────────────────── the part sheetui.js plugs in

export function calcxPart({ app, ed, S, has, C }) {
  const field = (box, k) => box.querySelector(`[data-cx="${k}"]`);
  const val = (box, k) => { const el = field(box, k); return el ? (el.type === 'checkbox' ? el.checked : el.value) : null; };
  const sw = (k, on) => `<label class="switch-wrap"><input type="checkbox" data-cx="${k}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
  const apply = (label, op) => ed().apply(label, [op]);
  const note = (text) => `<div class="insp-note muted">${escapeHtml(text)}</div>`;

  async function pickBook() {
    const queued = globalThis.__calcxFiles?.shift?.();
    if (queued) return queued;
    const [file] = await native.chooseFiles([{ name: BOOKS.join(', ').toUpperCase(), extensions: BOOKS }], { multiple: false });
    if (!file) return null;
    return { name: native.baseName(file.path), data: await native.readBase64(file) };
  }

  // ── scenarios

  async function mergeScenarios() {
    const e = ed();
    const others = e.book.sheets.map((s, i) => [s, i]).filter(([s, i]) => i !== S() && (s.scenarios ?? []).length);
    let file = null; let peek = null;
    const listHtml = () => {
      const src = file ? (peek?.sheets ?? []).map((s, i) => [s, i]).filter(([s]) => (s.scenarios ?? []).length) : others;
      if (!src.length) return note(L(file ? 'noneInFile' : 'noneInBook'));
      return `<div class="cx-list" role="listbox">${src.map(([s, i], k) => `<label class="cx-pick"><input type="radio" name="cx-src" data-cx="src:${i}" ${k === 0 ? 'checked' : ''}/>${icon('pagesPanel')}<b>${escapeHtml(s.name)}</b><span>${escapeHtml(L('count', { n: s.scenarios.length }))}</span></label>`).join('')}</div>`;
    };
    const v = await bodyDialog({
      title: L('scenarioMerge'), glyph: 'shCxScenarioMerge', width: 520,
      body: `${formRows([formRow('shMiscImportBook', L('book'), `<span class="cx-book"><code data-cx-name>${escapeHtml(L('thisBook'))}</code><button type="button" class="dialog-button" data-cx-open>${icon('folderOpen')}<span>${escapeHtml(L('otherBook'))}</span></button></span>`)], 130)}
        <div data-cx-list>${listHtml()}</div>${note(L('mergeNote'))}`,
      onMount: (box) => box.querySelector('[data-cx-open]').addEventListener('click', async () => {
        const f = await pickBook();
        if (!f) return;
        try { peek = await app.core('sheet.peekScenarios', { name: f.name, data: f.data }); file = f; } catch (err) { app.notify('warning', String(err?.message ?? err)); return; }
        box.querySelector('[data-cx-name]').textContent = f.name;
        box.querySelector('[data-cx-list]').innerHTML = listHtml();
      }),
      ok: L('merge'),
      read: (box) => {
        const el = box.querySelector('[data-cx^="src:"]:checked');
        if (!el) { app.notify('warning', L('pickSheet')); return null; }
        return Number(el.dataset.cx.slice(4));
      },
    });
    if (v === null) return;
    const op = file ? { op: 'scenarioMerge', sheet: S(), scenarios: peek.sheets[v].scenarios, source: `${file.name} · ${peek.sheets[v].name}` } : { op: 'scenarioMerge', sheet: S(), from: v };
    if (await apply('scenarioMerge', op)) app.notify('success', L('merged'));
  }

  async function scenarioPivot() {
    const e = ed();
    if (!(e.sheet.scenarios ?? []).length) { app.notify('info', L('noScenarios')); return; }
    const v = await bodyDialog({
      title: L('scenarioPivot'), glyph: 'shCxScenarioPivot', width: 460,
      body: `${formRows([formRow('shFunction', L('results'), `<input type="text" data-cx="results" value="${escapeHtml(cellName(e.sel.active.r, e.sel.active.c))}" placeholder="B10,B11" spellcheck="false" autofocus/>`)], 130)}${note(L('pivotNote'))}`,
      read: (box) => { const r = String(val(box, 'results') ?? '').trim(); return r || null; },
    });
    if (v) await apply('scenarioPivot', { op: 'scenarioPivot', sheet: S(), results: v });
  }

  // ── custom styles

  const styleList = async () => app.core('sheet.customStyles', { id: ed().id });

  /** The style editor: a name, the parts and the look of the chosen part, with a preview. */
  async function styleEditor(pivot, current = null, copyOf = false) {
    const info = await styleList();
    const parts = pivot ? PIVOT_PARTS : TABLE_PARTS;
    const els = JSON.parse(JSON.stringify(current?.elements ?? {}));
    const base = current ? (copyOf ? L('copyName', { name: current.name }) : current.name) : L(pivot ? 'pivotName' : 'tableName', { n: info.styles.filter((s) => s.pivot === pivot).length + 1 });
    const isDefault = Boolean(current && !copyOf && (pivot ? info.defaultPivot : info.defaultTable) === current.name);
    let part = parts[1];
    const preview = () => {
      const tb = { range: { r1: 0, c1: 0, r2: 5, c2: 3 }, header: true, totals: true, bandedRows: true, bandedCols: false, firstCol: true, lastCol: false };
      const rows = [];
      for (let r = 0; r <= 5; r += 1) {
        const cells = [];
        for (let c = 0; c <= 3; c += 1) {
          const l = customCellLook(tb, els, r, c);
          const b = els.wholeTable?.border;
          cells.push(`<td style="${l.fill ? `background:${l.fill};` : ''}${l.color ? `color:${l.color};` : ''}${l.bold ? 'font-weight:700;' : ''}${l.italic ? 'font-style:italic;' : ''}${b ? `border:1px solid ${b};` : ''}">${r === 0 ? 'ABCD'[c] : r === 5 ? (c ? '99' : '∑') : String(r * (c + 1))}</td>`);
        }
        rows.push(`<tr>${cells.join('')}</tr>`);
      }
      return `<table class="cx-preview">${rows.join('')}</table>`;
    };
    const color = (k, v) => `<span class="cx-color">${sw(`use:${k}`, Boolean(v))}<input type="color" data-cx="${k}" value="${escapeHtml(v || '#ffffff')}" aria-label="${escapeHtml(L(`el.${k}`))}"/></span>`;
    const partForm = () => {
      const e = els[part] ?? {};
      return formRows([
        formRow('fillColor', L('el.fill'), color('fill', e.fill)),
        formRow('textColor', L('el.color'), color('color', e.color)),
        formRow('bold', L('el.bold'), sw('bold', e.bold)),
        formRow('italic', L('el.italic'), sw('italic', e.italic)),
        formRow('tableBorders', L('el.border'), color('border', e.border)),
      ], 130);
    };
    const store = (box) => {
      const e = {};
      for (const k of ['fill', 'color', 'border']) if (val(box, `use:${k}`)) e[k] = val(box, k);
      if (val(box, 'bold')) e.bold = true;
      if (val(box, 'italic')) e.italic = true;
      if (Object.keys(e).length) els[part] = e; else delete els[part];
    };
    const redraw = (box) => {
      box.querySelector('[data-cx-part-form]').innerHTML = partForm();
      box.querySelector('[data-cx-preview]').innerHTML = preview();
      box.querySelectorAll('[data-cx-part]').forEach((b) => { b.classList.toggle('active', b.dataset.cxPart === part); b.classList.toggle('set', Boolean(els[b.dataset.cxPart])); });
    };
    const v = await bodyDialog({
      title: L(current && !copyOf ? (pivot ? 'modifyPivotStyle' : 'modifyTableStyle') : (pivot ? 'newPivotStyle' : 'newTableStyle')), glyph: pivot ? 'shCxPivotStyleNew' : 'shCxTableStyleNew', width: 680,
      body: `${formRows([formRow('tag', L('name'), `<input type="text" data-cx="name" value="${escapeHtml(base)}" spellcheck="false"/>`)], 130)}
        <div class="cx-style-edit"><div class="cx-parts-col"><div class="cx-parts" role="listbox" aria-label="${escapeHtml(L('parts'))}">${parts.map((k) => `<button type="button" class="cx-part" data-cx-part="${k}">${icon(PART_ICONS[k])}<span>${escapeHtml(L(`part.${k}`))}</span></button>`).join('')}</div>
        <button type="button" class="insp-button" data-cx-clear>${icon('clearFormat')}<span>${escapeHtml(L('clearPart'))}</span></button></div><div class="cx-part-side"><div data-cx-part-form></div><div class="cx-preview-box" data-cx-preview></div></div></div>
        ${formRows([formRow('star', L('setDefault'), sw('default', isDefault))], 130)}`,
      onMount: (box) => {
        redraw(box);
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-cx-part]');
          if (b) { store(box); part = b.dataset.cxPart; redraw(box); return; }
          if (ev.target.closest('[data-cx-clear]')) { delete els[part]; redraw(box); }
        });
        box.addEventListener('change', (ev) => {
          if (!ev.target.closest('[data-cx-part-form]')) return;
          // Picking a colour turns its switch on.
          const k = ev.target.dataset.cx;
          if (ev.target.type === 'color' && field(box, `use:${k}`)) field(box, `use:${k}`).checked = true;
          store(box);
          box.querySelector('[data-cx-preview]').innerHTML = preview();
          box.querySelectorAll('[data-cx-part]').forEach((x) => x.classList.toggle('set', Boolean(els[x.dataset.cxPart])));
        });
      },
      read: (box) => {
        store(box);
        const name = String(val(box, 'name') ?? '').trim();
        if (!name) { app.notify('warning', L('needName')); return null; }
        return { name, def: val(box, 'default') };
      },
    });
    if (!v) return null;
    const op = { op: 'customStyle', do: 'save', style: { name: v.name, pivot, elements: els } };
    if (current && !copyOf) op.old = current.name;
    const ops = [op];
    if (v.def) ops.push({ op: 'customStyle', do: 'default', pivot, name: v.name });
    else if (isDefault) ops.push({ op: 'customStyle', do: 'default', pivot, name: '' });
    return (await ed().apply('customStyle', ops)) ? v.name : null;
  }

  async function manageStyles() {
    for (;;) {
      const info = await styleList();
      let action = null;
      const row = (s, i) => {
        const def = (s.pivot ? info.defaultPivot : info.defaultTable) === s.name;
        const b = (act, glyph, label) => `<button type="button" class="icon-button" data-cx-act="${act}:${i}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
        return `<div class="names-row">${icon(s.pivot ? 'shPivotStyle' : 'shTblStyle')}<b>${escapeHtml(s.name)}</b><code>${escapeHtml(L(s.pivot ? 'kindPivot' : 'kindTable'))}${def ? ` · ${escapeHtml(L('isDefault'))}` : ''}</code>${b('modify', 'edit', L('modify'))}${b('copy', 'copy', L('duplicate'))}${b('default', 'star', L(def ? 'unsetDefault' : 'setDefault'))}${b('delete', 'trash', t('action.delete'))}</div>`;
      };
      await bodyDialog({
        title: L('customStyles'), glyph: 'shCxCustomStyles', width: 600, ok: t('action.close'),
        body: `<div class="names-list cx-styles">${info.styles.length ? info.styles.map(row).join('') : `<p class="muted">${escapeHtml(L('noStyles'))}</p>`}</div>
          <div class="insp-buttons"><button type="button" class="insp-button" data-cx-act="newTable">${icon('shCxTableStyleNew')}<span>${escapeHtml(L('newTableStyle'))}</span></button><button type="button" class="insp-button" data-cx-act="newPivot">${icon('shCxPivotStyleNew')}<span>${escapeHtml(L('newPivotStyle'))}</span></button></div>`,
        onMount: (box) => box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-cx-act]');
          if (!b) return;
          action = b.dataset.cxAct;
          box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="ok"]')?.click();
        }),
        read: () => true,
      });
      if (!action) return;
      const [kind, arg] = action.split(':');
      const s = info.styles[Number(arg)];
      if (kind === 'newTable') await styleEditor(false);
      else if (kind === 'newPivot') await styleEditor(true);
      else if (kind === 'modify') await styleEditor(s.pivot, s);
      else if (kind === 'copy') await styleEditor(s.pivot, s, true);
      else if (kind === 'default') {
        const def = (s.pivot ? info.defaultPivot : info.defaultTable) === s.name;
        await apply('customStyle', { op: 'customStyle', do: 'default', pivot: s.pivot, name: def ? '' : s.name });
      } else if (kind === 'delete') {
        if ((await confirmDialog({ title: L('deleteStyle'), message: L('deleteAsk', { name: s.name }), yes: t('action.delete'), danger: true, icon: 'trash' })) === 'yes') await apply('customStyle', { op: 'customStyle', do: 'delete', pivot: s.pivot, name: s.name });
      }
    }
  }

  // ── phonetic guides

  const activeCell = () => { const e = ed(); const { r, c } = e.sel.active; return { e, r, c, cell: e.cell(r, c) }; };
  const guideHere = () => { if (!has()) return null; const { e, r, c, cell } = activeCell(); return phoneticAt(e.sheet, cell, r, c); };
  const textHere = () => { if (!has()) return false; const { cell } = activeCell(); return Boolean(cell && cell.k === 's' && !String(cell.i ?? '').startsWith('=')); };

  /** "東京=とうきょう 都=と": parts and their readings, in the order of the text; a reading alone covers it all. */
  function parseReading(base, text) {
    const chars = [...base];
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    if (!tokens.some((x) => x.includes('='))) return text.trim() ? [{ from: 0, to: chars.length, text: text.trim() }] : [];
    const runs = [];
    let at = 0;
    for (const tok of tokens) {
      const [part, reading] = tok.split('=');
      if (!part || !reading) return null;
      const p = [...part];
      let found = -1;
      for (let i = at; i + p.length <= chars.length; i += 1) if (chars.slice(i, i + p.length).join('') === part) { found = i; break; }
      if (found < 0) return null;
      runs.push({ from: found, to: found + p.length, text: reading });
      at = found + p.length;
    }
    return runs;
  }
  const readingText = (base, p) => {
    if (!p?.runs?.length) return '';
    const chars = [...base];
    if (p.runs.length === 1 && p.runs[0].from === 0 && p.runs[0].to === chars.length) return p.runs[0].text;
    return p.runs.map((x) => `${chars.slice(x.from, x.to).join('')}=${x.text}`).join(' ');
  };

  async function editPhonetic() {
    const { e, r, c, cell } = activeCell();
    if (!textHere()) { app.notify('info', L('needText')); return; }
    const base = String(cell.v ?? '');
    const p = phoneticAt(e.sheet, cell, r, c);
    const v = await bodyDialog({
      title: L('phoneticEdit'), glyph: 'shCxPhoneticEdit', width: 520,
      body: `${formRows([
        formRow('textTool', L('cellText'), `<code>${escapeHtml(base)}</code>`),
        formRow('shCxPhoneticEdit', L('reading'), `<input type="text" data-cx="reading" value="${escapeHtml(readingText(base, p))}" spellcheck="false" autofocus/>`),
        formRow('eye', L('showGuide'), sw('show', p?.show ?? true)),
      ], 150)}${note(L('readingNote'))}`,
      read: (box) => {
        const runs = parseReading(base, String(val(box, 'reading') ?? ''));
        if (!runs) { app.notify('warning', L('badReading')); return null; }
        return { runs, show: val(box, 'show') };
      },
    });
    if (v) await apply('phonetic', { op: 'phonetic', sheet: S(), r, c, runs: v.runs, show: v.show });
  }

  async function toggleShow() {
    const e = ed();
    const on = !guideHere()?.show;
    await apply('phoneticShow', { op: 'phonetic', sheet: S(), ranges: e.usedRanges(), show: on });
  }

  async function phoneticSettings() {
    const e = ed();
    const s = { kind: 'fullKatakana', align: 'left', size: 6, ...(e.sheet.phonetic?.settings ?? {}) };
    const v = await bodyDialog({
      title: L('phoneticSettings'), glyph: 'shCxPhoneticSettings', width: 480,
      body: formRows([
        formRow('shCxPhoneticEdit', L('kind'), `<select data-cx="kind">${['hiragana', 'fullKatakana', 'halfKatakana', 'noConversion'].map((k) => opt(k, L(`kind.${k}`), s.kind)).join('')}</select>`),
        formRow('textAlignLeft', L('align'), `<select data-cx="align">${['noControl', 'left', 'center', 'distributed'].map((k) => opt(k, L(`align.${k}`), s.align)).join('')}</select>`),
        formRow('font', L('size'), `<input type="number" data-cx="size" min="1" max="72" step="0.5" value="${escapeHtml(String(s.size))}"/>`),
        formRow('textColor', L('el.color'), `<span class="cx-color">${sw('use:color', Boolean(s.color))}<input type="color" data-cx="color" value="${escapeHtml(s.color || '#404040')}" aria-label="${escapeHtml(L('el.color'))}"/></span>`),
      ], 150),
      read: (box) => ({ kind: val(box, 'kind'), align: val(box, 'align'), size: Math.max(1, Math.min(72, Number(val(box, 'size')) || 6)), ...(val(box, 'use:color') ? { color: val(box, 'color') } : {}), ...(s.font ? { font: s.font } : {}) }),
    });
    if (v) await apply('phoneticSettings', { op: 'phoneticSettings', sheet: S(), settings: v });
  }

  const commands = {
    'sh.scenarioMerge': C('sheet.cx.scenarioMerge', 'shCxScenarioMerge', () => mergeScenarios()),
    'sh.scenarioPivot': C('sheet.cx.scenarioPivot', 'shCxScenarioPivot', () => scenarioPivot(), { enabled: () => has() && Boolean((ed().sheet.scenarios ?? []).length) }),
    'sh.newTableStyle': C('sheet.cx.newTableStyle', 'shCxTableStyleNew', () => styleEditor(false)),
    'sh.newPivotStyle': C('sheet.cx.newPivotStyle', 'shCxPivotStyleNew', () => styleEditor(true)),
    'sh.customStyles': C('sheet.cx.customStyles', 'shCxCustomStyles', () => manageStyles()),
    'sh.phoneticEdit': C('sheet.cx.phoneticEdit', 'shCxPhoneticEdit', () => editPhonetic(), { enabled: () => textHere() }),
    'sh.phoneticShow': C('sheet.cx.phoneticShow', 'shCxPhoneticShow', () => toggleShow(), { checked: () => Boolean(guideHere()?.show) }),
    'sh.phoneticSettings': C('sheet.cx.phoneticSettings', 'shCxPhoneticSettings', () => phoneticSettings()),
  };

  const phoneticMenu = (menuItems) => ({ label: L('phoneticMenu'), icon: 'shCxPhoneticShow', items: menuItems(['sh.phoneticShow', 'sh.phoneticEdit', 'sh.phoneticSettings']) });
  const extendMenus = (m, menuItems) => {
    const out = { ...m };
    if (out.data) {
      out.data = out.data.map((x) => (x && typeof x === 'object' && Array.isArray(x.items) && x.icon === 'shGoalSeek' ? { ...x, items: [...x.items, 'sep', ...menuItems(['sh.scenarioMerge', 'sh.scenarioPivot'])] } : x));
    }
    if (out.format) out.format = [...out.format, 'sep', phoneticMenu(menuItems), { label: L('stylesMenu'), icon: 'shCxCustomStyles', items: menuItems(['sh.newTableStyle', 'sh.newPivotStyle', 'sep', 'sh.customStyles']) }];
    return out;
  };
  const cellMenuItems = () => (textHere() ? app.menuItems(['sep', 'sh.phoneticEdit', 'sh.phoneticShow']) : []);
  return { commands, extendMenus, cellMenuItems, styleEditor };
}

const PART_ICONS = {
  wholeTable: 'table', headerRow: 'shTblHeaderRow', totalRow: 'shTblTotalRow', firstColumn: 'shTblFirstCol', lastColumn: 'shTblLastCol',
  firstRowStripe: 'shTblBandedRows', secondRowStripe: 'shTblBandedRows', firstColumnStripe: 'shTblBandedCols', secondColumnStripe: 'shTblBandedCols', firstSubtotalRow: 'shSubtotal',
};

// ───────────────────────── quotes and translations for formulas

const serialToUnix = (n) => Math.round((Number(n) - 25569) * 86400);
const toSerial = (unix) => Math.floor(unix / 86400) + 25569;
const QUOTE_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const PROPS = ['date', 'close', 'open', 'high', 'low', 'volume'];

/**
 * STOCKHISTORY(stock, start, [end], [interval], [headers], [property…]) as the core asks for it (the arguments joined
 * by "|"): the rows as CSV, or null when they cannot be had now (the cell keeps the value it has).
 */
export async function stockRows(key, fetchText) {
  const a = key.split('|');
  const symbol = String(a[0] ?? '').trim();
  const start = Number(a[1]);
  if (!symbol || !Number.isFinite(start)) return null;
  const end = a[2] !== undefined && a[2] !== '' && Number.isFinite(Number(a[2])) ? Number(a[2]) : start;
  const interval = ['1d', '1wk', '1mo'][Number(a[3] || 0)] ?? '1d';
  const headers = a[4] === undefined || a[4] === '' ? 1 : Number(a[4]);
  const props = a.slice(5).filter((x) => x !== '').map(Number).filter((n) => n >= 0 && n <= 5);
  const cols = props.length ? props : [0, 1];
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${serialToUnix(Math.min(start, end))}&period2=${serialToUnix(Math.max(start, end) + 1)}&interval=${interval}`;
  let data = null;
  for (const host of QUOTE_HOSTS) {
    try { data = JSON.parse(await fetchText(`${host}${path}`)); break; } catch { /* the next host */ }
  }
  const res = data?.chart?.result?.[0];
  const q = res?.indicators?.quote?.[0];
  if (!res || !q || !Array.isArray(res.timestamp)) return null;
  const quote = (v) => (v === null || v === undefined ? '' : String(Math.round(v * 10000) / 10000));
  const value = (k, i) => (k === 0 ? String(toSerial(res.timestamp[i] + (res.meta?.gmtoffset ?? 0))) : quote(q[PROPS[k]]?.[i]));
  const lines = [];
  if (headers === 2) lines.push([symbol]);
  if (headers >= 1) lines.push(cols.map((k) => PROPS[k][0].toUpperCase() + PROPS[k].slice(1)));
  res.timestamp.forEach((_, i) => { if (q.close?.[i] !== null && q.close?.[i] !== undefined) lines.push(cols.map((k) => value(k, i))); });
  return lines.map((row) => row.map((x) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n');
}

/** TRANSLATE(text, [from], [to]) through the AI connection of the settings; null without one (the cell keeps its value). */
export async function translated(key) {
  const [from, to, ...rest] = key.split('|');
  const text = rest.join('|');
  if (globalThis.__calcxTranslate) return globalThis.__calcxTranslate(text, from, to);
  const ai = await import('../extras/ai.js');
  if (!ai.configured()) return null;
  const ask = [
    { role: 'system', content: `Translate the user's text${from ? ` from the language with code "${from}"` : ''} into the language with code "${to || 'en'}". Answer with the translation only, without quotes or notes.` },
    { role: 'user', content: text },
  ];
  const answer = await ai.chat(ask, () => {}).promise;
  return String(answer ?? '').trim() || null;
}
