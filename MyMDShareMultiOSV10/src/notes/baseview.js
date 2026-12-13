// A .base file in a tab: the notes its filter finds as a table, cards or a list (domain/bases.js).
// The bar above holds the views (tabs, + to add one, right click to rename, duplicate or delete), the
// view's kind, its columns, sort, grouping, an extra filter and a button for a new note. Table cells of
// properties are edited in place (the note's front matter changes); a column header sorts, its border
// sets the width. Formula columns (formula.<name>) are worked out from the note's properties; the row under a
// table holds a summary per column (count, sum, average …, click to choose). Everything the bar changes is
// saved to the .base file.
import { baseRows, columnKey, columnName, columnValue, coverOf, FILE_COLUMNS, formulaError, isEditableColumn, parseBase, parseCellValue, propertyNames, stringifyBase, SUMMARIES, summaryText, valueText, VIEW_TYPES } from '../domain/bases.js';
import { setFrontmatter, splitFrontmatter } from '../domain/frontmatter.js';
import { escapeHtml } from '../domain/markdown.js';
import { basename, dirname, join, stem } from '../domain/paths.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const SAVE_DELAY = 400;
const VIEW_ICONS = { table: 'table', cards: 'grid', list: 'list' };
const attr = escapeHtml;

/** Files as the base functions want them. */
export function baseFiles(session) {
  const index = session.index;
  const back = new Map();
  for (const path of index.notes) for (const link of index.meta.get(path)?.links ?? []) {
    const target = index.resolve(String(link.path ?? link.target ?? '').split('#')[0], path);
    if (target && target !== path) back.set(target, (back.get(target) ?? 0) + 1);
  }
  return index.notes.map((path) => ({ path, text: index.texts.get(path) ?? '', meta: index.meta.get(path), backlinks: back.get(path) ?? 0, ...index.files.get(path) }));
}

export const columnLabel = (column) => (columnKey(column) ? t(columnKey(column)) : columnName(column));

/** A view's rows as HTML (the tab and a ```base``` block in a note share it); editable only in the tab. */
export function baseViewHtml(session, base, view, { editable = false, extraFilter = '', from = '' } = {}) {
  const files = baseFiles(session).filter((f) => f.path !== from);
  let result;
  try { result = baseRows(base, view, files, extraFilter); } catch (error) { return `<div class="query-error">${escapeHtml(String(error?.message ?? error))}</div>`; }
  if (!result.total) return `<div class="base-empty muted">${icon('database')}<span>${escapeHtml(t('bases.empty'))}</span></div>`;
  const cell = (row, column) => {
    const value = columnValue(row.file, column, base.formulas);
    if (column === 'file.name') return `<a class="internal-link base-link" data-href="${attr(row.path)}" href="#">${escapeHtml(stem(row.path))}</a>`;
    if (column === 'file.tags' || (Array.isArray(value) && column === 'tags')) return (value ?? []).map((tag) => `<a class="tag" data-tag="${attr(String(tag).replace(/^#/, ''))}" href="#">#${escapeHtml(String(tag).replace(/^#/, ''))}</a>`).join(' ');
    if (typeof value === 'boolean') return `<input type="checkbox" ${value ? 'checked' : ''} ${editable ? `data-base-check="${attr(column)}"` : 'disabled'}>`;
    if (column === 'file.size') return escapeHtml(value < 1024 ? `${value} B` : `${(value / 1024).toFixed(1)} KB`);
    return escapeHtml(valueText(value));
  };
  const groupHead = (key) => (key == null ? '' : `<div class="base-group">${icon('folderOpen')}<b>${escapeHtml(key || t('bases.noValue'))}</b></div>`);
  const resolve = (p) => session.index.resolve(p, '');
  let body = '';
  for (const group of result.groups) {
    if (view.type === 'cards') {
      body += `${groupHead(group.key)}<div class="base-cards">${group.rows.map((row) => {
        const cover = coverOf(row.file, resolve);
        return `<div class="base-card" data-path="${attr(row.path)}">${cover ? `<div class="base-cover"><img data-vault-src="${attr(cover)}" alt="" loading="lazy"></div>` : `<div class="base-cover none">${icon('note')}</div>`}
          <div class="base-card-body"><a class="internal-link base-link" data-href="${attr(row.path)}" href="#">${escapeHtml(stem(row.path))}</a>
          ${view.columns.filter((c) => c !== 'file.name').map((c) => { const html = cell(row, c); return html ? `<div class="base-prop"><span class="muted">${escapeHtml(columnLabel(c))}</span><span>${html}</span></div>` : ''; }).join('')}</div></div>`;
      }).join('')}</div>`;
    } else if (view.type === 'list') {
      body += `${groupHead(group.key)}<ul class="base-list">${group.rows.map((row) => `<li data-path="${attr(row.path)}">${icon('note')}<a class="internal-link base-link" data-href="${attr(row.path)}" href="#">${escapeHtml(stem(row.path))}</a>${view.columns.filter((c) => c !== 'file.name').map((c) => { const html = cell(row, c); return html ? `<span class="base-chip">${html}</span>` : ''; }).join('')}</li>`).join('')}</ul>`;
    } else {
      const sort = view.sort || 'file.name';
      const head = view.columns.map((c) => {
        const on = sort === c || sort === `-${c}`;
        const width = view.widths?.[c];
        const formula = c.startsWith('formula.') ? base.formulas?.[c.slice(8)] : null;
        const bad = formula != null && formulaError(formula);
        const tip = formula != null ? `${c.slice(8)} = ${formula}${bad ? `\n⚠ ${bad}` : ''}\n${t('bases.sortTip')}` : t('bases.sortTip');
        return `<th data-col="${attr(c)}"${width ? ` style="width:${width}px"` : ''}${bad ? ' class="is-bad"' : ''} title="${attr(tip)}">${formula != null ? icon(bad ? 'warning' : 'formula', 'icon tiny') : ''}<span>${escapeHtml(columnLabel(c))}</span>${on ? icon(sort.startsWith('-') ? 'arrowDown' : 'arrowUp', 'icon tiny') : ''}${editable ? '<i class="base-col-grip" data-grip></i>' : ''}</th>`;
      }).join('');
      const sums = Object.keys(view.summaries ?? {}).length;
      const foot = editable || sums ? `<tfoot><tr>${view.columns.map((c) => {
        const kind = view.summaries?.[c];
        const text = summaryText(base, view, group.rows, c);
        return `<td data-col="${attr(c)}" class="base-summary${kind ? ' on' : ''}"${editable ? ` data-summary="${attr(c)}" title="${attr(t('bases.summaryTip'))}"` : ''}>${kind ? `<span class="muted">${escapeHtml(t(`bases.sum.${kind}`))}</span> <b>${escapeHtml(text)}</b>` : editable ? `<span class="base-summary-add">${icon('summary', 'icon tiny')}</span>` : ''}</td>`;
      }).join('')}</tr></tfoot>` : '';
      body += `${groupHead(group.key)}<div class="base-table-wrap"><table class="base-table${Object.keys(view.widths ?? {}).length ? ' sized' : ''}"><thead><tr>${head}</tr></thead><tbody>${group.rows.map((row) => `<tr data-path="${attr(row.path)}">${view.columns.map((c) => `<td data-col="${attr(c)}"${editable && isEditableColumn(c) ? ' class="editable" tabindex="0"' : ''}>${cell(row, c)}</td>`).join('')}</tr>`).join('')}</tbody>${foot}</table></div>`;
    }
  }
  const shown = result.groups.reduce((n, g) => n + g.rows.length, 0);
  return `${body}<div class="base-count muted">${escapeHtml(t('bases.count', { count: shown, total: result.total }))}</div>`;
}

export class BaseView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = 'base';
    this.path = state.path;
    this.viewIndex = Number(state.view) || 0;
    this.search = '';
    this.el = document.createElement('div');
    this.el.className = 'view base-view';
    this.el.innerHTML = '<div class="base-bar"></div><div class="base-body markdown-body"></div>';
    this.bar = this.el.querySelector('.base-bar');
    this.body = this.el.querySelector('.base-body');
    this.bind();
  }

  get session() { return this.app.session; }
  get view() { return this.base.views[Math.min(this.viewIndex, this.base.views.length - 1)]; }

  title() { return stem(this.path); }
  icon() { return 'database'; }
  state() { return { type: 'base', path: this.path, view: this.viewIndex }; }

  async load() {
    const text = await this.session.read(this.path);
    this.text = text;
    this.base = parseBase(text);
    this.render();
  }

  // ───────────────────────── drawing

  render() {
    if (!this.base) return;
    this.renderBar();
    this.renderBody();
  }

  renderBar() {
    const v = this.view;
    const tabs = this.base.views.map((view, k) => `<button type="button" class="base-tab${k === this.viewIndex ? ' active' : ''}" data-base-view="${k}" title="${attr(t('bases.viewTip'))}">${icon(VIEW_ICONS[view.type])}<span>${escapeHtml(view.name)}</span></button>`).join('');
    const kinds = VIEW_TYPES.map((type) => `<button type="button" class="segment${v.type === type ? ' active' : ''}" data-base-type="${type}" title="${attr(t(`bases.type.${type}`))}" aria-label="${attr(t(`bases.type.${type}`))}">${icon(VIEW_ICONS[type])}</button>`).join('');
    const tool = (act, glyph, key, extra = '') => `<button type="button" class="icon-button base-tool ${extra}" data-base-act="${act}" title="${attr(t(key))}" aria-label="${attr(t(key))}">${icon(glyph)}</button>`;
    this.bar.innerHTML = `<div class="base-tabs">${tabs}${tool('addView', 'plus', 'bases.addView')}</div>
      <div class="base-tools">
        <span class="segmented base-kinds" role="radiogroup">${kinds}</span>
        ${tool('columns', 'columns', 'bases.columns')}${tool('formulas', 'formula', 'bases.formulas', Object.keys(this.base.formulas ?? {}).length ? 'on' : '')}${tool('sort', 'sortAZ', 'bases.sort')}${tool('group', 'folderOpen', 'bases.group', v.group ? 'on' : '')}${tool('filter', 'filter', 'bases.filter', this.base.filter || v.filter ? 'on' : '')}
        <label class="base-search">${icon('search')}<input type="search" data-base-search placeholder="${attr(t('bases.searchHint'))}" value="${attr(this.search)}" spellcheck="false"></label>
        ${tool('newNote', 'noteNew', 'bases.newNote')}
      </div>`;
  }

  renderBody() {
    const scroll = this.body.scrollTop;
    this.body.innerHTML = baseViewHtml(this.session, this.base, this.view, { editable: true, extraFilter: this.search });
    this.body.scrollTop = scroll;
    this.hydrate();
  }

  hydrate() {
    for (const img of this.body.querySelectorAll('img[data-vault-src]')) {
      this.session.url(img.dataset.vaultSrc).then((url) => { img.src = url; }).catch(() => img.closest('.base-cover')?.classList.add('none'));
    }
  }

  // ───────────────────────── saving

  change(fn, { body = true } = {}) {
    fn(this.base);
    this.renderBar();
    if (body) this.renderBody();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY);
  }

  async save() {
    clearTimeout(this.saveTimer);
    const text = stringifyBase(this.base);
    if (text === this.text) return;
    this.text = text;
    try { await this.session.write(this.path, text); } catch (error) { this.app.showError('error.save', error, this.path); }
  }

  // ───────────────────────── input

  bind() {
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.el.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('[data-base-view]');
      if (tab) { e.preventDefault(); this.viewMenu(Number(tab.dataset.baseView), tab); }
    });
    this.el.addEventListener('input', (e) => {
      if (!e.target.matches('[data-base-search]')) return;
      this.search = e.target.value;
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.renderBody(), 150);
    });
    this.el.addEventListener('change', (e) => {
      const box = e.target.closest('[data-base-check]');
      if (box) this.writeProperty(box.closest('tr').dataset.path, box.dataset.baseCheck, box.checked);
    });
    this.el.addEventListener('dblclick', (e) => { const td = e.target.closest('td.editable'); if (td) this.editCell(td); });
    this.el.addEventListener('keydown', (e) => {
      const td = e.target.closest?.('td.editable');
      if (td && (e.key === 'Enter' || e.key === 'F2') && !td.querySelector('input')) { e.preventDefault(); this.editCell(td); }
    });
    this.el.addEventListener('mousedown', (e) => { const grip = e.target.closest('[data-grip]'); if (grip) this.startResize(grip.closest('th'), e); });
  }

  async onClick(e) {
    const link = e.target.closest('.base-link');
    if (link) { e.preventDefault(); this.app.openLink(link.dataset.href, this.path, { newLeaf: e.ctrlKey || e.metaKey }); return; }
    const tag = e.target.closest('a.tag[data-tag]');
    if (tag) { e.preventDefault(); this.app.searchTag?.(tag.dataset.tag); return; }
    const card = e.target.closest('.base-card');
    if (card && !e.target.closest('a, input')) { this.app.openFile(card.dataset.path); return; }
    const tab = e.target.closest('[data-base-view]');
    if (tab) { this.viewIndex = Number(tab.dataset.baseView); this.render(); this.app.layoutChanged?.(); return; }
    const kind = e.target.closest('[data-base-type]');
    if (kind) { this.change(() => { this.view.type = kind.dataset.baseType; }); return; }
    const sum = e.target.closest('[data-summary]');
    if (sum) { this.summaryMenu(sum.dataset.summary, sum); return; }
    const th = e.target.closest('th[data-col]');
    if (th && !e.target.closest('[data-grip]')) {
      const c = th.dataset.col;
      this.change(() => { this.view.sort = this.view.sort === c ? `-${c}` : c; });
      return;
    }
    const act = e.target.closest('[data-base-act]');
    if (!act) return;
    const id = act.dataset.baseAct;
    if (id === 'addView') {
      const name = await this.app.prompt(t('bases.viewName'), t('bases.newViewName', { n: this.base.views.length + 1 }));
      if (!name) return;
      this.change(() => { this.base.views.push({ ...structuredClone(this.view), name, widths: {} }); this.viewIndex = this.base.views.length - 1; });
    } else if (id === 'columns') this.columnsMenu(act);
    else if (id === 'formulas') this.formulasMenu(act);
    else if (id === 'sort') this.sortMenu(act);
    else if (id === 'group') this.groupMenu(act);
    else if (id === 'filter') {
      const value = await this.app.prompt(t('bases.filterPrompt'), this.base.filter);
      if (value != null) this.change(() => { this.base.filter = value.trim(); });
    } else if (id === 'newNote') this.newNote();
  }

  properties() {
    const names = propertyNames(baseFiles(this.session));
    return [...FILE_COLUMNS, ...Object.keys(this.base.formulas ?? {}).map((n) => `formula.${n}`), ...names.filter((n) => !FILE_COLUMNS.includes(n))];
  }

  /** Formulas of the base: add one, change or remove one. */
  async formulasMenu(anchor) {
    const formulas = this.base.formulas ?? {};
    const items = [
      { id: 'new', label: t('bases.newFormula'), icon: 'plus' },
      ...(Object.keys(formulas).length ? [{ separator: true }] : []),
      ...Object.entries(formulas).map(([name, src]) => ({ id: `edit:${name}`, label: `${name} = ${src}`, icon: formulaError(src) ? 'warning' : 'formula' })),
    ];
    const id = await this.pick(items, anchor, { icon: 'formula', title: t('bases.formulas') });
    if (!id) return;
    if (id === 'new') {
      const raw = await this.app.prompt(t('bases.formulaName'), '');
      const name = raw?.trim().replace(/\s+/g, '_');
      if (!name) return;
      if (!/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(name)) { this.app.notify('error', t('bases.formulaBadName')); return; }
      const src = await this.app.prompt(t('bases.formulaPrompt'), formulas[name] ?? '');
      if (src == null || !src.trim()) return;
      this.setFormula(name, src.trim(), true);
      return;
    }
    const name = id.slice(5);
    const src = await this.app.prompt(t('bases.formulaPrompt'), formulas[name]);
    if (src == null) return;
    this.setFormula(name, src.trim(), false);
  }

  /** A formula set (shown as a column of this view when new) or removed when empty. */
  setFormula(name, src, show) {
    const bad = src && formulaError(src);
    this.change((base) => {
      base.formulas = { ...(base.formulas ?? {}) };
      const column = `formula.${name}`;
      if (!src) {
        delete base.formulas[name];
        for (const v of base.views) {
          if (v.columns.length > 1) v.columns = v.columns.filter((c) => c !== column);
          if (v.sort === column || v.sort === `-${column}`) v.sort = '';
          if (v.group === column) v.group = '';
          delete v.summaries?.[column];
        }
        return;
      }
      base.formulas[name] = src;
      if (show && !this.view.columns.includes(column)) this.view.columns = [...this.view.columns, column];
    });
    if (bad) this.app.notify('error', t('bases.formulaError', { error: bad }));
  }

  /** The summary of a column (none, count, sum …). */
  async summaryMenu(column, anchor) {
    const now = this.view.summaries?.[column] ?? '';
    const items = [{ id: 'sum:', label: t('bases.sum.none'), icon: 'close', checked: !now }, { separator: true }, ...SUMMARIES.map((s) => ({ id: `sum:${s}`, label: t(`bases.sum.${s}`), icon: 'summary', checked: now === s }))];
    const id = await this.app.pickMenu(items, this.app.anchorBelow(anchor), { icon: 'summary', title: columnLabel(column) });
    if (id == null) return;
    const kind = id.slice(4);
    this.change(() => {
      const sums = { ...(this.view.summaries ?? {}) };
      if (kind) sums[column] = kind; else delete sums[column];
      this.view.summaries = sums;
    });
  }

  async pick(items, anchor, header) {
    return this.app.pickMenu(items, this.app.anchorBelow(anchor), header);
  }

  async columnsMenu(anchor) {
    const shown = new Set(this.view.columns);
    const id = await this.pick(this.properties().map((c) => ({ id: `col:${c}`, label: columnLabel(c), icon: c.startsWith('file.') ? 'file' : c.startsWith('formula.') ? 'formula' : 'properties', checked: shown.has(c) })), anchor, { icon: 'columns', title: t('bases.columns') });
    if (!id) return;
    const c = id.slice(4);
    this.change(() => { const cols = this.view.columns; this.view.columns = cols.includes(c) ? (cols.length > 1 ? cols.filter((x) => x !== c) : cols) : [...cols, c]; });
  }

  async sortMenu(anchor) {
    const sort = this.view.sort || 'file.name';
    const items = this.properties().flatMap((c) => [
      { id: `sort:${c}`, label: `${columnLabel(c)} ↑`, icon: 'arrowUp', checked: sort === c },
      { id: `sort:-${c}`, label: `${columnLabel(c)} ↓`, icon: 'arrowDown', checked: sort === `-${c}` },
    ]);
    const id = await this.pick(items, anchor, { icon: 'sortAZ', title: t('bases.sort') });
    if (id) this.change(() => { this.view.sort = id.slice(5); });
  }

  async groupMenu(anchor) {
    const items = [{ id: 'group:', label: t('bases.noGroup'), icon: 'close', checked: !this.view.group }, { separator: true }, ...this.properties().filter((c) => c !== 'file.name').map((c) => ({ id: `group:${c}`, label: columnLabel(c), icon: 'folderOpen', checked: this.view.group === c }))];
    const id = await this.pick(items, anchor, { icon: 'folderOpen', title: t('bases.group') });
    if (id != null && id !== undefined) this.change(() => { this.view.group = id.slice(6); });
  }

  async viewMenu(k, anchor) {
    const id = await this.pick([
      { id: 'rename', label: t('bases.renameView'), icon: 'rename' },
      { id: 'duplicate', label: t('bases.duplicateView'), icon: 'duplicate' },
      { id: 'filter', label: t('bases.viewFilter'), icon: 'filter' },
      { separator: true },
      { id: 'delete', label: t('bases.deleteView'), icon: 'trash', disabled: this.base.views.length < 2 },
    ], anchor, { icon: 'database', title: this.base.views[k].name });
    const view = this.base.views[k];
    if (id === 'rename') { const name = await this.app.prompt(t('bases.viewName'), view.name); if (name) this.change(() => { view.name = name; }, { body: false }); }
    if (id === 'duplicate') this.change(() => { this.base.views.splice(k + 1, 0, { ...structuredClone(view), name: `${view.name} 2` }); this.viewIndex = k + 1; });
    if (id === 'filter') { const value = await this.app.prompt(t('bases.filterPrompt'), view.filter); if (value != null) this.change(() => { view.filter = value.trim(); }); }
    if (id === 'delete' && this.base.views.length > 1) this.change(() => { this.base.views.splice(k, 1); this.viewIndex = Math.max(0, Math.min(this.viewIndex, this.base.views.length - 1)); });
  }

  /** A note in the base's folder, with the properties the view shows. */
  async newNote() {
    const name = await this.app.prompt(t('bases.newNotePrompt'), t('bases.untitled'));
    if (!name) return;
    const folder = dirname(this.path);
    const props = Object.fromEntries(this.view.columns.filter(isEditableColumn).map((c) => [c, null]));
    const tag = /(?:^|\s)tag:#?([^\s()]+)/.exec(`${this.base.filter} ${this.view.filter}`)?.[1];
    if (tag) props.tags = [tag];
    const path = join(folder, `${name}.md`);
    try {
      const made = await this.session.create(path, setFrontmatter(`# ${name}\n`, props));
      this.renderBody();
      this.app.notify('success', t('notice.noteCreated', { name: stem(made) }));
    } catch (error) { this.app.showError('error.save', error, path); }
  }

  editCell(td) {
    const path = td.closest('tr').dataset.path;
    const column = td.dataset.col;
    const file = baseFiles(this.session).find((f) => f.path === path);
    const old = file ? columnValue(file, column, this.base.formulas) : null;
    const input = document.createElement('input');
    input.className = 'base-cell-input';
    input.value = valueText(old);
    td.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      if (commit && input.value !== valueText(old)) this.writeProperty(path, column, parseCellValue(input.value, old));
      else this.renderBody();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } e.stopPropagation(); });
    input.addEventListener('blur', () => finish(true));
  }

  /** A property of a note set from the base (null removes it). */
  async writeProperty(path, column, value) {
    const text = await this.session.read(path);
    const fm = { ...(splitFrontmatter(text).frontmatter ?? {}) };
    if (value == null) delete fm[column]; else fm[column] = value;
    try {
      await this.session.write(path, setFrontmatter(text, fm));
      this.app.refreshPath?.(path, this);
    } catch (error) { this.app.showError('error.save', error, path); }
    this.renderBody();
  }

  startResize(th, e) {
    e.preventDefault();
    e.stopPropagation();
    const table = th.closest('table');
    const startX = e.clientX;
    const start = th.getBoundingClientRect().width;
    const doc = th.ownerDocument;
    for (const h of table.querySelectorAll('th')) h.style.width = `${h.getBoundingClientRect().width}px`;
    table.classList.add('sized');
    const move = (ev) => { th.style.width = `${Math.max(40, start + ev.clientX - startX)}px`; };
    const up = () => {
      doc.removeEventListener('mousemove', move, true);
      doc.removeEventListener('mouseup', up, true);
      const widths = Object.fromEntries([...table.querySelectorAll('th')].map((h) => [h.dataset.col, Math.round(h.getBoundingClientRect().width)]));
      this.change(() => { this.view.widths = widths; }, { body: false });
    };
    doc.addEventListener('mousemove', move, true);
    doc.addEventListener('mouseup', up, true);
  }

  // ───────────────────────── workspace

  renamed(path) { this.path = path; }
  externalChange() {
    this.session.read(this.path).then((fresh) => { if (fresh !== this.text) { this.text = fresh; this.base = parseBase(fresh); this.render(); } }).catch(() => {});
  }
  vaultChanged() { clearTimeout(this.refreshTimer); this.refreshTimer = setTimeout(() => this.renderBody(), 120); }
  settingsChanged() { this.render(); }
  focus() {}
  destroy() { this.save(); this.el.remove(); }
}

export const BASE_TEMPLATE = (name) => `filter: ""\nviews:\n  - name: ${JSON.stringify(name)}\n    type: "table"\n    columns: ["file.name", "file.tags", "file.mtime"]\n`;
export const baseTitle = (path) => basename(path).replace(/\.base$/i, '');
