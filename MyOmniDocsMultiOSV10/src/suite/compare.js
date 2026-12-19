// Two versions of a workbook or a presentation side by side: what was added, removed and changed, as a
// report of its own. (Text documents and PDFs have their own comparison.)
import { H, core } from '../extras/host.js';
import * as native from '../platform/native.js';
import { plainText } from '../slide/render.js';
import { unlock } from '../office/lock.js';
import { SHEET_EXT, SLIDE_EXT } from '../office/common.js';
import { t } from '../i18n.js';
import { cellName } from '../sheet/refs.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** The longest common run of two lists: pairs [i, j] of equal items (a window that grows as it must). */
export function align(a, b) {
  const pairs = [];
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) { pairs.push([from, from]); from += 1; }
  let endA = a.length; let endB = b.length;
  const tail = [];
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; tail.unshift([endA, endB]); }
  const n = endA - from; const m = endB - from;
  if (n && m) {
    if (n * m > 25e6) { for (let i = 0; i < Math.min(n, m); i += 1) if (a[from + i] === b[from + i]) pairs.push([from + i, from + i]); } else {
      const width = m + 1;
      const table = new Uint32Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) table[i * width + j] = a[from + i] === b[from + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      let i = 0; let j = 0;
      while (i < n && j < m) {
        if (a[from + i] === b[from + j]) { pairs.push([from + i, from + j]); i += 1; j += 1; } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1; else j += 1;
      }
    }
  }
  return [...pairs, ...tail];
}

const shownValue = (c) => { const v = c?.v; const text = c?.i?.startsWith?.('=') ? `${c.i}${c.d !== undefined || v !== undefined ? `  (${c.d ?? (typeof v === 'object' ? v?.e ?? '' : v)})` : ''}` : c?.i ?? c?.d ?? v ?? ''; return String(text); };
const keyOf = (c) => `${c?.i ?? ''}${c?.i?.startsWith?.('=') ? '' : `\u0001${typeof c?.v === 'object' ? JSON.stringify(c.v) : c?.v ?? ''}`}`;

function rowsOf(sheet) {
  const rows = new Map();
  for (const c of sheet.cells ?? []) { if (c.i === undefined && c.v === undefined) continue; if (!rows.has(c.r)) rows.set(c.r, new Map()); rows.get(c.r).set(c.c, c); }
  const last = Math.max(-1, ...rows.keys());
  return Array.from({ length: Math.min(last + 1, 200000) }, (_, r) => rows.get(r) ?? new Map());
}

/** What differs between two books (sheet.snapshot): [{ kind, sheet, cell, before, after }]. */
export function compareBooks(before, after) {
  const out = [];
  const names = new Map(after.sheets.map((s) => [s.name, s]));
  for (const old of before.sheets) {
    const now = names.get(old.name);
    if (!now) { out.push({ kind: 'sheetRemoved', sheet: old.name, cell: '', before: old.name, after: '' }); continue; }
    names.delete(old.name);
    const a = rowsOf(old); const b = rowsOf(now);
    const sign = (row) => [...row].sort((x, y) => x[0] - y[0]).map(([c, cell]) => `${c}:${keyOf(cell)}`).join('\u0002');
    const same = align(a.map(sign), b.map(sign));
    let i = 0; let j = 0;
    for (const [p, q] of [...same, [a.length, b.length]]) {
      // Between two equal rows: as many as there are on both sides are changed ones, the rest is new or gone.
      while (i < p || j < q) {
        if (i < p && j < q) {
          for (const c of [...new Set([...a[i].keys(), ...b[j].keys()])].sort((x, y) => x - y)) {
            const x = a[i].get(c); const y = b[j].get(c);
            if (keyOf(x) !== keyOf(y)) out.push({ kind: !x ? 'added' : !y ? 'removed' : 'changed', sheet: now.name, cell: cellName(j, c), before: shownValue(x), after: shownValue(y) });
          }
          i += 1; j += 1;
        } else if (i < p) { if (a[i].size) out.push({ kind: 'rowRemoved', sheet: now.name, cell: `${i + 1}`, before: [...a[i].values()].map(shownValue).join(' | '), after: '' }); i += 1; } else { if (b[j].size) out.push({ kind: 'rowAdded', sheet: now.name, cell: `${j + 1}`, before: '', after: [...b[j].values()].map(shownValue).join(' | ') }); j += 1; }
      }
      i = p + 1; j = q + 1;
    }
  }
  for (const name of names.keys()) out.push({ kind: 'sheetAdded', sheet: name, cell: '', before: '', after: name });
  return out;
}

const slideText = (s) => (s.elements ?? []).map((el) => plainText(el.text)).filter(Boolean);
const titleOf = (s) => plainText((s.elements ?? []).find((el) => el.placeholder === 'title')?.text) || slideText(s)[0] || '';
const looks = (el) => JSON.stringify({ x: Math.round(el.x ?? 0), y: Math.round(el.y ?? 0), w: Math.round(el.w ?? 0), h: Math.round(el.h ?? 0), fill: el.fill ?? null, line: el.line ?? null, src: String(el.src ?? el.data ?? '').length });

/** What differs between two presentations: [{ kind, slide, before, after }]. */
export function comparePresentations(before, after) {
  const out = [];
  const whole = (s) => JSON.stringify([slideText(s), (s.elements ?? []).map(looks)]);
  const a = before.slides; const b = after.slides;
  const same = align(a.map(whole), b.map(whole));
  const pair = (x, y, j) => {
    const p = slideText(x); const q = slideText(y);
    const kept = align(p, q);
    let i = 0; let k = 0;
    const size = out.length;
    for (const [m, n] of [...kept, [p.length, q.length]]) {
      while (i < m || k < n) { out.push({ kind: i < m && k < n ? 'changed' : i < m ? 'removed' : 'added', slide: j + 1, before: i < m ? p[i] : '', after: k < n ? q[k] : '' }); if (i < m) i += 1; if (k < n) k += 1; }
      i = m + 1; k = n + 1;
    }
    if (out.length === size || x.elements?.length !== y.elements?.length) out.push({ kind: 'look', slide: j + 1, before: t('compareTool.objects', { n: x.elements?.length ?? 0 }), after: t('compareTool.objects', { n: y.elements?.length ?? 0 }) });
    const notes = [x.notes, y.notes].map((n) => (typeof n === 'string' ? n : plainText(n)));
    if (notes[0] !== notes[1]) out.push({ kind: 'notes', slide: j + 1, before: notes[0], after: notes[1] });
  };
  let i = 0; let j = 0;
  for (const [p, q] of [...same, [a.length, b.length]]) {
    // Changed slides first by their title, then by their place.
    const left = []; const right = [];
    for (; i < p; i += 1) left.push(i);
    for (; j < q; j += 1) right.push(j);
    for (const x of [...left]) { const y = right.find((r) => titleOf(b[r]) && titleOf(b[r]) === titleOf(a[x])); if (y !== undefined) { pair(a[x], b[y], y); left.splice(left.indexOf(x), 1); right.splice(right.indexOf(y), 1); } }
    while (left.length && right.length && left.length === right.length) { const x = left.shift(); const y = right.shift(); pair(a[x], b[y], y); }
    for (const x of left) out.push({ kind: 'slideRemoved', slide: x + 1, before: slideText(a[x]).join(' / '), after: '' });
    for (const y of right) out.push({ kind: 'slideAdded', slide: y + 1, before: '', after: slideText(b[y]).join(' / ') });
    i = p + 1; j = q + 1;
  }
  return out;
}

const COLORS = { added: '#e3f4e6', rowAdded: '#e3f4e6', sheetAdded: '#e3f4e6', slideAdded: '#e3f4e6', removed: '#fbe4e4', rowRemoved: '#fbe4e4', sheetRemoved: '#fbe4e4', slideRemoved: '#fbe4e4' };
function reportHtml(changes, names, type) {
  const where = type === 'sheet' ? [t('compareTool.sheet'), t('compareTool.cell')] : [t('compareTool.slide')];
  const head = [...where, t('compareTool.what'), t('compareTool.before'), t('compareTool.after')];
  const row = (c) => `<tr>${(type === 'sheet' ? [c.sheet, c.cell] : [c.slide]).map((x) => `<td>${esc(x)}</td>`).join('')}<td style="background:${COLORS[c.kind] ?? '#fff4d6'}">${esc(t(`compareTool.${c.kind}`))}</td><td>${esc(c.before).replace(/\n/g, '<br>')}</td><td>${esc(c.after).replace(/\n/g, '<br>')}</td></tr>`;
  return `<h1>${esc(t('compareTool.title'))}</h1><p>${esc(t('compareTool.beforeFile'))}: ${esc(names[0])}<br>${esc(t('compareTool.afterFile'))}: ${esc(names[1])}<br>${esc(t('compareTool.count', { n: changes.length }))}</p><table><tbody><tr>${head.map((h) => `<th style="background:#e8edf7">${esc(h)}</th>`).join('')}</tr>${changes.slice(0, 3000).map(row).join('')}</tbody></table>`;
}

/** Review → Compare with another file: this document is the newer one. values { name, data } for the checks. */
export async function compareFiles(values = null) {
  const doc = H.activeDoc();
  if (!doc) return null;
  if (!doc.editor) { H.run('compareDocs'); return null; }
  if (doc.type === 'pdf') { H.run('pdf.compare'); return null; }
  let other = values;
  if (!other) {
    const [file] = await native.chooseFiles([{ name: t(doc.type === 'sheet' ? 'filter.sheet' : 'filter.slide'), extensions: doc.type === 'sheet' ? SHEET_EXT : SLIDE_EXT }], { multiple: false });
    if (!file) return null;
    const name = native.baseName(file.path ?? file.file?.name);
    const opened = await unlock(name, await native.readBase64(file));
    if (!opened) return null;
    other = { name, data: opened.data };
  }
  const changes = await H.busy(t('compare.working'), async () => {
    if (doc.type === 'sheet') {
      const old = await core('sheet.open', { name: other.name, data: other.data });
      try { return compareBooks(old, await core('sheet.snapshot', { id: doc.editor.id })); } finally { core('sheet.close', { id: old.id }).catch(() => {}); }
    }
    return comparePresentations(await core('slide.import', { name: other.name, data: other.data }), doc.editor.pres);
  });
  if (!changes.length) { H.notify('success', t('compareTool.same')); return { changes, doc: null }; }
  const model = await core('fromHtml', { html: reportHtml(changes, [other.name, doc.name], doc.type) });
  if (doc.type === 'sheet') Object.assign(model.page, { width: 297, height: 210, landscape: true });
  const made = await H.newDocument(model, t('compareTool.report', { name: String(doc.name).replace(/\.[^.]+$/, '') }));
  H.notify('info', t('compareTool.count', { n: changes.length }));
  return { changes, doc: made };
}
