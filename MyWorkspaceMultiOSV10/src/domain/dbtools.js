// Database pages, more: CSV in and out, and the numbers a chart view draws. Rules for the database itself
// are in database.js.

import { addProp, addRecord, displayValue, ensureDatabase, propOf, recordTitle, valueOf, viewRecords } from './database.js';
import { isEmpty } from './formula.js';

const COMPUTED = new Set(['formula', 'rollup', 'created', 'creator', 'updated', 'updater']);

// ── CSV ──

/** Rows of cells from CSV text: quotes, doubled quotes, commas and line breaks inside quotes, CRLF, a BOM. */
export function parseCsv(text) {
  const source = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((cells) => cells.some((item) => item.trim() !== ''));
}

const csvCell = (value) => (/[",\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export function toCsv(rows) {
  return rows.map((cells) => cells.map((cell) => csvCell(String(cell ?? ''))).join(',')).join('\r\n');
}

/** The records a view shows, as CSV: its shown properties as columns (every record and property without a view). */
export function databaseCsv(ws, page, view = null, english = false) {
  ensureDatabase(page);
  const props = page.db.props.filter((prop, index) => index === 0 || !(view?.hidden || []).includes(prop.id));
  const records = view ? viewRecords(ws, page, view) : page.db.records;
  // Dates and numbers as they are (not formatted), so a spreadsheet reads them as dates and numbers.
  const cell = (record, prop) => {
    const value = valueOf(ws, page, record, prop);
    if (prop.type === 'number' && value !== '') return String(value);
    if (prop.type === 'checkbox') return value ? 'true' : 'false';
    return displayValue(ws, page, record, prop, english);
  };
  return toCsv([props.map((prop) => prop.name), ...records.map((record) => props.map((prop) => cell(record, prop)))]);
}

const YES = new Set(['true', 'yes', 'y', '1', '✓', 'o', 'x', '예', '네', 'checked', 'on']);

/** A cell as the value its property keeps (select names, people by name or mail, linked records by title). */
function cellValue(ws, prop, text) {
  const word = String(text ?? '').trim();
  switch (prop.type) {
    case 'number': {
      const number = Number(word.replace(/[,\s₩$]/g, '').replace(/%$/, ''));
      if (!word || !Number.isFinite(number)) return '';
      return word.endsWith('%') ? number / 100 : number;
    }
    case 'checkbox': return YES.has(word.toLowerCase());
    case 'date': {
      const match = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(word);
      return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
    }
    case 'multi': return word.split(',').map((item) => item.trim()).filter(Boolean);
    case 'person': return word.split(',').map((item) => item.trim()).filter(Boolean)
      .map((name) => (ws.users || []).find((user) => [user.name, user.email, user.account, user.id].filter(Boolean).some((key) => String(key).toLowerCase() === name.toLowerCase()))?.id)
      .filter(Boolean);
    case 'relation': {
      const target = (ws.articles || []).find((item) => item.id === prop.relation.pageId && item.kind === 'table');
      if (!target) return [];
      ensureDatabase(target);
      return word.split(',').map((item) => item.trim()).filter(Boolean)
        .map((title) => target.db.records.find((record) => recordTitle(target, record) === title)?.id).filter(Boolean);
    }
    default: return word;
  }
}

/**
 * Adds a CSV's rows as records. Columns match properties by name (case ignored); a column with no property
 * becomes a text property; with no column named like the title, the first column is the title.
 * Returns { added, made } (made: the names of the new properties).
 */
export function importCsv(ws, pageId, text, actorId) {
  const page = (ws.articles || []).find((item) => item.id === pageId && item.kind === 'table');
  if (!page) throw new Error('not-found');
  ensureDatabase(page);
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('csv-empty');
  const head = rows[0].map((name) => name.trim());
  const find = (name) => page.db.props.find((prop) => prop.name.toLowerCase() === name.toLowerCase());
  const titleAt = head.findIndex((name) => find(name)?.type === 'title');
  const made = [];
  const columns = head.map((name, index) => {
    if (index === 0 && titleAt < 0) return page.db.props[0];
    if (!name) return null;
    const found = find(name);
    if (found) return COMPUTED.has(found.type) ? null : found;
    made.push(name);
    return addProp(ws, pageId, { name, type: 'text' }, actorId);
  });
  let added = 0;
  for (const cells of rows.slice(1)) {
    const values = {};
    columns.forEach((prop, index) => { if (prop) values[prop.id] = cellValue(ws, prop, cells[index] ?? ''); });
    addRecord(ws, pageId, values, actorId);
    added += 1;
  }
  return { added, made };
}

// ── Charts ──

const MONTH = /^\d{4}-\d{2}/;

/**
 * What a chart view draws: one bar (slice, point) per value of its axis property, each with the records'
 * count, or the sum, average, least or most of a number property. Returns { groups: [{ key, label, color,
 * value, count }], x, y } (x, y: the properties, or null).
 */
export function chartData(ws, page, view, records, english = false) {
  ensureDatabase(page);
  const chart = view?.chart || {};
  const x = propOf(page.db, chart.x);
  const y = chart.measure === 'count' ? null : propOf(page.db, chart.y);
  const groups = new Map();
  const group = (key, label, color = '') => {
    if (!groups.has(key)) groups.set(key, { key, label, color, numbers: [], count: 0 });
    return groups.get(key);
  };
  // Choice properties keep their options' order (and every option shows, even with no records).
  if (x?.options) for (const option of x.options) group(option.id, english ? option.name : (option.ko || option.name), option.color);
  if (x?.type === 'checkbox') { group('true', '✓', 'green'); group('false', '—', 'gray'); }
  for (const record of records) {
    let keys = [];
    if (!x) keys = [['', english ? 'All' : '모두']];
    else {
      const value = valueOf(ws, page, record, x);
      if (x.type === 'checkbox') keys = [[String(Boolean(value)), value ? '✓' : '—']];
      else if (x.options) keys = (Array.isArray(value) ? value : [value]).filter(Boolean).map((id) => [id, '']);
      else if (['person', 'creator', 'updater'].includes(x.type)) keys = (value || []).map((id) => [id, (ws.users || []).find((user) => user.id === id)?.name || id]);
      else if (['date', 'created', 'updated'].includes(x.type) || (typeof value === 'string' && MONTH.test(value) && x.type === 'formula')) {
        const month = String(value || '').slice(0, 7);
        keys = MONTH.test(month) ? [[month, month]] : [];
      } else {
        const text = displayValue(ws, page, record, x, english);
        keys = text ? [[text, text]] : [];
      }
      if (!keys.length) keys = [['', english ? 'No value' : '값 없음']];
    }
    const number = y ? Number(valueOf(ws, page, record, y)) : NaN;
    for (const [key, label] of keys) {
      const item = group(key, groups.get(key)?.label || label);
      item.count += 1;
      if (y && !isEmpty(valueOf(ws, page, record, y)) && Number.isFinite(number)) item.numbers.push(number);
    }
  }
  const measure = chart.measure || 'count';
  let list = [...groups.values()].map((item) => {
    let value = item.count;
    if (y) {
      const n = item.numbers;
      value = measure === 'sum' ? n.reduce((a, b) => a + b, 0)
        : measure === 'average' ? (n.length ? n.reduce((a, b) => a + b, 0) / n.length : 0)
          : measure === 'min' ? (n.length ? Math.min(...n) : 0)
            : (n.length ? Math.max(...n) : 0);
      value = Math.round(value * 100) / 100;
    }
    return { key: item.key, label: item.label, color: item.color, value, count: item.count };
  });
  if (x && ['date', 'created', 'updated'].includes(x.type)) list.sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.key.localeCompare(b.key)));
  if (chart.sort === 'value') list = list.slice().sort((a, b) => b.value - a.value);
  return { groups: list, x, y };
}
