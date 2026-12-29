// A production plan and measured times out of a table: finds the columns by their
// headings (Korean or English), turns clock times and dates into model time.
import { fitBest } from './fit.js';
import { toNumber } from './table.js';

const HEADINGS = {
  time: /^(투입|시작|착수|생산|계획)?\s*(시각|시간|일시|일자|날짜|시작일)$|^(투입|착수|시작|계획일|생산일)$|release|^start|^(date ?)?time$|^date$/i,
  type: /제품|품목|품명|품번|모델|유형|종류|product|item|part|type|model|sku/i,
  qty: /수량|개수|생산량|물량|quantity|qty|amount|count|pieces|units/i,
  due: /납기|마감|완료일|출하|due|deadline|deliver|ship/i,
};
const PER_UNIT = { s: 1, min: 60, h: 3600, day: 86400 };

/** Seconds of a clock time or a date ("2026-03-02 08:30", "3/2/2026 8:30", "08:30", "1:02:30"), else NaN. */
export function clockSeconds(cell) {
  const text = String(cell ?? '').trim();
  const m = /^(?:(\d{4})[-./]\s?(\d{1,2})[-./]\s?(\d{1,2})\.?|(\d{1,2})\/(\d{1,2})\/(\d{4}))?(?:[T\s]*)(?:(오전|오후|AM|PM)?\s*(\d{1,3}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*(AM|PM)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(text);
  if (!m || !text || (m[8] == null && !m[1] && !m[6])) return NaN;
  const day = m[1] ? Date.UTC(m[1], m[2] - 1, m[3]) : m[6] ? Date.UTC(m[6], m[4] - 1, m[5]) : 0;
  let hour = Number(m[8] ?? 0); const half = (m[7] ?? m[11] ?? '').toUpperCase();
  if (half === '오후' || half === 'PM') hour = hour === 12 ? 12 : hour + 12; else if ((half === '오전' || half === 'AM') && hour === 12) hour = 0;
  return day / 1000 + hour * 3600 + Number(m[9] ?? 0) * 60 + Number(m[10] ?? 0);
}

/** Which column holds what; null when the first row is not a heading. */
function columnsOf(head) {
  const at = {};
  for (const key of ['due', 'qty', 'type', 'time']) {
    const i = head.findIndex((h, k) => typeof h === 'string' && HEADINGS[key].test(h.trim()) && !Object.values(at).includes(k));
    if (i >= 0) at[key] = i;
  }
  return Object.keys(at).length ? at : null;
}

/**
 * Rows of a source's production plan: { rows: [{ time, type, qty, due }], skipped, clock }.
 * Numbers are model time as they are; clock times and dates count from the first release.
 */
export function planFromTable(table, unit = 'min') {
  const at = columnsOf(table[0] ?? []);
  const cols = at ?? { time: 0, type: 1, qty: 2, due: 3 };
  if (cols.type == null && cols.qty == null) return { rows: [], skipped: table.length, clock: false };
  const read = (cell) => { const n = toNumber(cell); if (Number.isFinite(n)) return { v: n }; const c = clockSeconds(cell); return Number.isFinite(c) ? { v: c / PER_UNIT[unit], clock: true } : null; };
  const rows = []; let skipped = 0;
  for (const r of table.slice(at ? 1 : 0)) {
    const time = cols.time == null || r[cols.time] === '' || r[cols.time] == null ? { v: 0 } : read(r[cols.time]);
    const type = String(cols.type == null ? 'Part' : r[cols.type] ?? '').trim(); const qty = cols.qty == null ? 1 : Math.round(toNumber(r[cols.qty]));
    if (!time || !type || !(qty > 0)) { skipped += 1; continue; }
    const due = cols.due == null || r[cols.due] === '' || r[cols.due] == null ? null : read(r[cols.due]);
    // A due date without a time of day means the end of that day.
    if (due?.clock && /\d[-./]\s?\d/.test(r[cols.due]) && (!/:/.test(r[cols.due]) || /\s0?0:00(:00)?$/.test(r[cols.due]))) due.v += 86400 / PER_UNIT[unit];
    rows.push({ time, type, qty, due });
  }
  const starts = rows.filter((r) => r.time.clock).map((r) => r.time.v); const origin = starts.length ? starts.reduce((a, b) => Math.min(a, b), Infinity) : 0;
  const local = (t) => +(t.v - (t.clock ? origin : 0)).toFixed(4);
  return { rows: rows.map((r) => ({ time: Math.max(0, local(r.time)), type: r.type, qty: r.qty, due: r.due ? Math.max(0, local(r.due)) : 0 })).sort((a, b) => a.time - b.time), skipped, clock: starts.length > 0 };
}

/**
 * Measured times by station: a column per station (heading = its name), or two columns
 * (station, time). `names` are the stations of the model, `fallback` takes a column whose
 * heading names none. Returns [{ name, values }].
 */
export function measuredTimes(table, names, unit = 'min', fallback = null) {
  const known = new Map(names.map((n) => [n.trim().toLowerCase(), n]));
  const find = (cell) => known.get(String(cell ?? '').trim().toLowerCase());
  const read = (cell) => { const n = toNumber(cell); if (Number.isFinite(n)) return n; const c = clockSeconds(cell); return Number.isFinite(c) && c < 86400 * 30 ? c / PER_UNIT[unit] : NaN; };
  const out = new Map(); const add = (name, v) => { if (!(v >= 0)) return; if (out.has(name)) out.get(name).push(v); else out.set(name, [v]); };
  const head = table[0] ?? [];
  if (head.some(find)) {
    head.forEach((h, i) => { const name = find(h); if (name) for (const r of table.slice(1)) add(name, read(r[i])); });
  } else {
    const width = Math.max(0, ...table.map((r) => r.length));
    let station = -1; for (let i = 0; i < width && station < 0; i++) if (table.some((r) => find(r[i]))) station = i;
    const numeric = (i) => i !== station && table.slice(1).some((r) => Number.isFinite(read(r[i])));
    // The last column with numbers: the ones before it are often dates or counters.
    let time = head.findIndex((h, i) => i !== station && typeof h === 'string' && /시간|time|duration|cycle/i.test(h) && numeric(i));
    for (let i = width - 1; i >= 0 && time < 0; i--) if (numeric(i) || (table.length === 1 && i !== station && Number.isFinite(read(head[i])))) time = i;
    if (time >= 0) for (const r of table) { const name = station >= 0 ? find(r[station]) : fallback; if (name) add(name, read(r[time])); }
  }
  return [...out].map(([name, values]) => ({ name, values }));
}

/** Best distribution for each station's measured times (at least two values). */
export const fitTimes = (measured) => measured.filter((m) => m.values.length > 1).map((m) => ({ ...m, ...fitBest(m.values) }));
