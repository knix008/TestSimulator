// The schedule table: a BIM schedule's rows (label, type, count, length, area, volume, rebar weight) in the
// middle of the window like a spreadsheet tab. A click on a column heading sorts by it (again: the other way),
// the foot of the table has a total per type and a grand total, a button saves the CSV, and a double click on a
// row selects that element (in the tree and the 3D view). Values come from the schedule's computed result and
// follow every recompute. Styles: src/styles-schedule.css (class names start with "sched-").
import { icon } from '../icons.js';
import { SCHEDULE_COLUMNS, scheduleCsv } from '../wb/arch-types.js';
import '../styles-schedule.css';

const TEXT = {
  csv: { ko: 'CSV 저장', en: 'Save CSV' },
  csvTip: { ko: '이 표를 CSV 파일로 저장합니다', en: 'Saves this table as a CSV file' },
  rows: { ko: (n) => `${n}개 요소`, en: (n) => `${n} element${n === 1 ? '' : 's'}` },
  total: { ko: '합계', en: 'Total' },
  all: { ko: '전체 합계', en: 'Grand total' },
  pick: { ko: '두 번 누르면 그 요소를 고릅니다', en: 'Double-click a row to select that element' },
  sortTip: { ko: '눌러서 이 열로 정렬', en: 'Click to sort by this column' },
  missing: { ko: '수량표가 문서에 없습니다.', en: 'The schedule is no longer in the document.' },
  empty: { ko: '수량을 셀 요소가 없습니다.', en: 'There are no elements to count.' },
  error: { ko: '수량표를 계산할 수 없습니다.', en: 'The schedule could not be computed.' },
};

const el = (tag, cls, attrs = {}) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }
  return e;
};

/** A value of a column as shown (lengths in m, areas in m², volumes in m³, weights in kg). */
export function cellText(column, value, language = 'en') {
  if (column.scale == null) return String(value ?? '');
  const n = (Number(value) || 0) * column.scale;
  return n.toLocaleString(language === 'ko' ? 'ko-KR' : 'en-US', { minimumFractionDigits: column.digits, maximumFractionDigits: column.digits });
}

/** Rows sorted by a column (numbers by value, texts in the language's order); ties keep their order. */
export function sortRows(rows, key, dir = 1, language = 'en') {
  const col = SCHEDULE_COLUMNS.find((c) => c.key === key);
  if (!col) return rows.slice();
  const cmp = col.scale == null
    ? (a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? ''), language === 'ko' ? 'ko' : 'en', { numeric: true })
    : (a, b) => (Number(a[key]) || 0) - (Number(b[key]) || 0);
  return rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => dir * cmp(a, b) || i - j).map(([r]) => r);
}

export class ScheduleView {
  constructor(host, { app, name }) {
    this.host = host;
    this.app = app;
    this.name = name;
    this.sort = { key: null, dir: 1 };
    this.selected = null;
    this.pending = 0;
    this.disposers = [];
    this.build();
    const doc = this.doc();
    if (doc?.on) this.disposers.push(doc.on((type) => this.onDocEvent(type)));
    this.render();
  }

  lang() { return this.app.lang?.() === 'ko' ? 'ko' : 'en'; }
  t(key, ...args) { const v = TEXT[key]?.[this.lang()]; return typeof v === 'function' ? v(...args) : v ?? key; }
  doc() { return this.app.doc?.() ?? null; }
  obj() { const o = this.doc()?.get(this.name); return o?.type === 'arch.schedule' ? o : null; }
  result() { return this.doc()?.results.get(this.name) ?? null; }

  build() {
    this.root = el('div', 'sched-view');
    const bar = el('div', 'sched-bar');
    this.title = el('span', 'sched-title');
    this.count = el('span', 'sched-count');
    this.csvButton = el('button', 'button sched-csv', { type: 'button', title: this.t('csvTip'), 'data-schedule-csv': '' });
    bar.append(this.title, this.count, el('span', 'sched-grow'), this.csvButton);
    this.scroll = el('div', 'sched-scroll');
    this.table = el('table', 'sched-table');
    this.scroll.append(this.table);
    this.message = el('div', 'sched-message');
    this.root.append(bar, this.scroll, this.message);
    this.host.append(this.root);
    const on = (target, type, fn) => { target.addEventListener(type, fn); this.disposers.push(() => target.removeEventListener(type, fn)); };
    on(this.csvButton, 'click', () => this.saveCsv());
    on(this.table, 'click', (e) => {
      const th = e.target.closest('th[data-sort]');
      if (th) { this.sortBy(th.dataset.sort); return; }
      const tr = e.target.closest('tr[data-name]');
      if (tr) { this.selected = tr.dataset.name; this.markSelected(); }
    });
    on(this.table, 'dblclick', (e) => {
      const tr = e.target.closest('tr[data-name]');
      if (tr) this.pick(tr.dataset.name);
    });
  }

  /** The context menu: the schedule as a file, the row's object. */
  contextEntries(target, ctx) {
    const row = target.closest?.('tr[data-name]');
    if (row) this.pick(row.dataset.name);
    const text = () => [...(this.table?.rows ?? [])].map((r) => [...r.cells].map((c) => c.textContent.trim()).join('\t')).join('\n');
    return [{ x: 'report.copyAll', run: () => ctx.copyText(text()) }, 'arch.scheduleCsv', '-', ...(row ? ['view.fitSelection', 'std.rename', 'std.placement'] : []), 'arch.schedule'];
  }

  destroy() {
    for (const d of this.disposers.splice(0)) { try { d(); } catch { /* gone */ } }
    if (this.pending) cancelAnimationFrame(this.pending);
    this.root.remove();
  }

  onDocEvent(type) {
    if (['recomputed', 'changed', 'add', 'label', 'remove'].includes(type)) this.schedule();
  }

  schedule() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.render(); });
  }

  /** Sorts by a column; the same column again turns the order round. */
  sortBy(key) {
    this.sort = this.sort.key === key ? { key, dir: -this.sort.dir } : { key, dir: 1 };
    this.render();
  }

  /** Selects the element of a row in the tree and the 3D view. */
  pick(name) {
    if (!this.doc()?.get(name)) return;
    this.selected = name;
    this.markSelected();
    this.app.select?.([name]);
  }

  saveCsv() {
    const obj = this.obj(); const r = this.result();
    if (!obj || !r?.table) return null;
    const csv = scheduleCsv(r.table, this.lang());
    const stem = String(obj.label || obj.name).replace(/[\\/:*?"<>|]+/g, '_');
    return this.app.saveFile?.(`${stem}.csv`, csv, 'text/csv', 'csv');
  }

  markSelected() {
    for (const tr of this.table.querySelectorAll('tr[data-name]')) tr.classList.toggle('selected', tr.dataset.name === this.selected);
  }

  render() {
    const L = this.lang();
    this.csvButton.innerHTML = `${icon('archScheduleCsv')}<span>${this.t('csv')}</span>`;
    this.csvButton.title = this.t('csvTip');
    const obj = this.obj();
    if (!obj) { this.table.innerHTML = ''; this.title.textContent = ''; this.count.textContent = ''; this.message.textContent = this.t('missing'); this.message.hidden = false; return; }
    this.title.innerHTML = `${icon('archSchedule')}<span>${escapeText(obj.label)}</span>`;
    const r = this.result();
    const table = r?.table;
    if (!table) {
      this.table.innerHTML = '';
      this.count.textContent = '';
      this.message.textContent = r?.error ? `${this.t('error')} ${r.error}` : '';
      this.message.hidden = !r?.error;
      return;
    }
    const rows = this.sort.key ? sortRows(table.rows, this.sort.key, this.sort.dir, L) : table.rows;
    this.count.textContent = `${this.t('rows', table.rows.length)} · ${this.t('pick')}`;
    this.message.hidden = table.rows.length > 0;
    this.message.textContent = table.rows.length ? '' : this.t('empty');
    const head = SCHEDULE_COLUMNS.map((c) => {
      const mark = this.sort.key === c.key ? (this.sort.dir > 0 ? ' ▲' : ' ▼') : '';
      return `<th data-sort="${c.key}" class="${c.scale == null ? 'text' : 'num'}${this.sort.key === c.key ? ' sorted' : ''}" title="${escapeText(this.t('sortTip'))}">${escapeText(L === 'ko' ? c.ko : c.en)}${mark}</th>`;
    }).join('');
    const cells = (row) => SCHEDULE_COLUMNS.map((c) => `<td class="${c.scale == null ? 'text' : 'num'}">${escapeText(cellText(c, row[c.key], L))}</td>`).join('');
    const body = rows.map((row) => `<tr data-name="${escapeText(row.name)}"${row.name === this.selected ? ' class="selected"' : ''}>${cells(row)}</tr>`).join('');
    const grand = table.totals.reduce((s, t) => ({ ...s, count: s.count + t.count, length: s.length + t.length, area: s.area + t.area, volume: s.volume + t.volume, weight: s.weight + (t.weight ?? 0) }), { label: this.t('all'), type: '', count: 0, length: 0, area: 0, volume: 0, weight: 0 });
    const perType = table.totals.length > 1 ? table.totals.map((t) => `<tr class="sched-subtotal">${cells({ ...t, label: `${this.t('total')}: ${t.type}`, type: t.type })}</tr>`).join('') : '';
    this.table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody><tfoot>${perType}<tr class="sched-total" data-schedule-total="">${cells(grand)}</tr></tfoot>`;
  }
}

const escapeText = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
