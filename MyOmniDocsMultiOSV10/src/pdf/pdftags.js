// The tag tree by hand: tags added, taken away and moved (the reading order), content of a page tagged by a
// box drawn around it, the reading order shown on the pages, and the cells of a table (header or data, what a
// header heads, the rows and columns a cell spans).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { formDialog, openDialog } from './pdfdialog.js';
import { TAG_TYPES } from './pdfdoc.js';

const SCOPES = ['', 'Row', 'Column', 'Both'];

export function tagsPart(app, { ed, C, has, panelState }) {
  const none = (v) => v === null || v === undefined;
  /** The tree as it is now (read again after a change). */
  async function tree(e) {
    if (e.access?.tags && e.access.count === (e.editCount ?? 0)) return e.access.tags;
    const r = await app.core('pdf.tags', { id: e.doc.id });
    if (e.access) Object.assign(e.access, { tags: r.tags, count: e.editCount ?? 0 });
    return r.tags ?? [];
  }
  /** A tag with its parent (null: the root) and its place among the parent's tags. */
  function find(list, id, parent = null) {
    for (const [i, x] of (list ?? []).entries()) {
      if (x.id === id) return { tag: x, parent, siblings: list, index: i };
      const deeper = find(x.children, id, x);
      if (deeper) return deeper;
    }
    return null;
  }
  const picked = () => (none(panelState.tag) ? null : panelState.tag);
  const onTag = { enabled: () => has() && !none(picked()) };

  async function changed(e, label, ops) {
    const ok = await e.edit(label, ops);
    e.access = null;
    app.renderPanels('right');
    if (e.readingOrder) await showOrder(e);
    return ok;
  }

  async function addTag() {
    const e = ed();
    const list = await tree(e);
    const at = picked() !== null ? find(list, picked()) : null;
    const v = await formDialog({ title: t('pdf.tagAdd'), icon: 'pdfTagAdd', fields: [
      { id: 'type', label: t('pdf.tag.type'), icon: 'tag', type: 'select', value: 'P', options: TAG_TYPES.filter((x) => x !== 'Artifact').map((x) => [x, x]) },
      { id: 'where', label: t('pdf.tag.where'), icon: 'listNumber', type: 'select', value: at ? 'after' : 'end', options: [...(at ? [['after', t('pdf.tag.after')], ['inside', t('pdf.tag.inside')]] : []), ['end', t('pdf.tag.end')]] },
      { id: 'title', label: t('doc.title'), icon: 'textTool', value: '' },
    ] });
    if (!v) return;
    const op = { op: 'addTag', type: v.type, title: v.title };
    if (at && v.where === 'after') Object.assign(op, { parent: at.parent?.id ?? 0, index: at.index + 1 });
    if (at && v.where === 'inside') op.parent = at.tag.id;
    if (!(await changed(e, 'addTag', [op]))) return;
    const made = e.doc.notes?.find((n) => n.op === 'addTag')?.tag;
    if (!none(made)) panelState.tag = made;
  }

  async function deleteTag() {
    const e = ed();
    const id = picked();
    panelState.tag = null;
    await changed(e, 'removeTag', [{ op: 'removeTag', tag: id, keepContent: true }]);
  }

  /** The picked tag one place up or down among its siblings, into the one before it, or out of its parent. */
  async function moveTag(how) {
    const e = ed();
    const at = find(await tree(e), picked());
    if (!at) return;
    let op = null;
    if (how === 'up' && at.index > 0) op = { index: at.index - 1 };
    if (how === 'down' && at.index < at.siblings.length - 1) op = { index: at.index + 1 };
    if (how === 'in' && at.index > 0) op = { parent: at.siblings[at.index - 1].id };
    if (how === 'out' && at.parent) {
      const up = find(await tree(e), at.parent.id);
      op = { parent: up.parent?.id ?? 0, index: up.index + 1 };
    }
    if (!op) { app.notify('info', t('pdf.tag.cannotMove')); return; }
    await changed(e, 'moveTag', [{ op: 'moveTag', tag: at.tag.id, ...op }]);
  }

  /** A box drawn with the tag tool: what is inside it becomes a tag of the type chosen. */
  async function tagBox(e, page, rect) {
    const list = await tree(e);
    const at = picked() !== null ? find(list, picked()) : null;
    const group = at && ['Document', 'Sect', 'Part', 'Div', 'Art', 'L', 'Table', 'TR', 'THead', 'TBody', 'TFoot', 'Form'].includes(at.tag.type) ? at.tag : null;
    const v = await formDialog({ title: t('pdf.tool.tagBox'), icon: 'pdfTagBox', note: t('pdf.tagBox.note'), fields: [
      { id: 'type', label: t('pdf.tag.type'), icon: 'tag', type: 'select', value: 'P', options: TAG_TYPES.map((x) => [x, x === 'Artifact' ? t('pdf.tag.artifact') : x]) },
      ...(group ? [{ id: 'inside', label: t('pdf.tag.insideOf', { type: group.type }), icon: 'listNumber', type: 'checkbox', value: true }] : []),
    ] });
    if (!v) return;
    const op = { op: 'tagContent', page, rect: rect.map((x) => Math.round(x * 100) / 100), type: v.type };
    if (group && v.inside) op.parent = group.id;
    try { await changed(e, 'tagContent', [op]); } catch (error) { app.notify('warning', String(error?.message ?? error)); }
  }

  // ───────────────────────── the reading order on the pages

  async function showOrder(e) {
    for (const node of e.pagesEl.querySelectorAll('.pdf-order')) node.remove();
    if (!e.readingOrder) return;
    const near = [...new Set([e.page - 1, e.page, e.page + 1])].filter((p) => p >= 0 && p < e.pageCount);
    for (const p of near) {
      const boxes = await app.core('pdf.tagBoxes', { id: e.doc.id, page: p }).catch(() => []);
      const node = e.pagesEl.children[p];
      if (!node || !e.readingOrder) continue;
      const layer = document.createElement('div');
      layer.className = 'pdf-order';
      layer.innerHTML = boxes.map((b) => `<button type="button" class="pdf-order-box ${b.tag === null ? 'untagged' : ''} ${b.tag === picked() ? 'active' : ''}" data-tag="${b.tag ?? ''}" title="${escapeHtml(b.type ?? t('pdf.tag.untagged'))}" style="left:${b.rect[0] * e.scale}px;top:${b.rect[1] * e.scale}px;width:${Math.max(4, b.rect[2] * e.scale)}px;height:${Math.max(4, b.rect[3] * e.scale)}px"><span>${b.order ?? '·'}${b.type ? ` ${escapeHtml(b.type)}` : ''}</span></button>`).join('');
      layer.addEventListener('pointerdown', (event) => event.stopPropagation());
      layer.addEventListener('click', (event) => {
        const b = event.target.closest('.pdf-order-box');
        if (!b?.dataset.tag) return;
        panelState.tag = Number(b.dataset.tag);
        panelState.right = 'access';
        app.showPanel('right');
        app.renderPanels('right');
        for (const x of e.pagesEl.querySelectorAll('.pdf-order-box')) x.classList.toggle('active', x === b);
      });
      node.append(layer);
    }
  }

  async function readingOrder() {
    const e = ed();
    e.readingOrder = !e.readingOrder;
    await showOrder(e);
    app.refresh();
  }

  // ───────────────────────── tables

  async function tableEditor() {
    const e = ed();
    const list = await tree(e);
    // The picked tag, or the table it is in.
    let at = picked() !== null ? find(list, picked()) : null;
    while (at && at.tag.type !== 'Table') at = at.parent ? find(list, at.parent.id) : null;
    if (!at) { app.notify('info', t('pdf.tableEditor.none')); return; }
    const table = await app.core('pdf.tagTable', { id: e.doc.id, tag: at.tag.id });
    if (!table.rows.length) { app.notify('info', t('pdf.tableEditor.empty')); return; }
    const cells = table.rows.flatMap((r) => r.cells);
    const state = new Map(cells.map((c) => [c.tag, { type: c.type, scope: c.scope ?? '', rowSpan: c.rowSpan, colSpan: c.colSpan }]));
    const cellHtml = (c) => {
      const s = state.get(c.tag);
      return `<td class="pdf-tt-cell ${s.type === 'TH' ? 'head' : ''}" data-cell="${c.tag}">
        <div class="pdf-tt-text" title="${escapeHtml(c.text)}">${escapeHtml(c.text.slice(0, 30) || '—')}</div>
        <div class="pdf-tt-tools">
          <button type="button" class="button" data-tt="type" title="${escapeHtml(t('pdf.tableEditor.type'))}">${icon('pdfTableHead')}<span>${s.type}</span></button>
          <button type="button" class="button" data-tt="scope" title="${escapeHtml(t('pdf.tableEditor.scope'))}">${icon('pdfTableScope')}<span>${escapeHtml(s.scope ? t(`pdf.tableEditor.scope.${s.scope}`) : '—')}</span></button>
        </div>
        <div class="pdf-tt-tools"><label title="${escapeHtml(t('pdf.tableEditor.rowSpan'))}">${icon('shRowHeight')}<input type="number" min="1" max="99" data-tt="rowSpan" value="${s.rowSpan}"/></label><label title="${escapeHtml(t('pdf.tableEditor.colSpan'))}">${icon('shColWidth')}<input type="number" min="1" max="99" data-tt="colSpan" value="${s.colSpan}"/></label></div>
      </td>`;
    };
    const body = `<div class="pdf-tt"><table>${table.rows.map((r) => `<tr>${r.cells.map(cellHtml).join('')}</tr>`).join('')}</table></div><p class="muted form-note">${escapeHtml(t('pdf.tableEditor.note'))}</p>`;
    const answer = await openDialog({
      id: 'tagTable', title: t('pdf.tableEditor'), icon: 'pdfTableTags', width: 720, body,
      buttons: [{ id: 'firstRow', label: t('pdf.tableEditor.firstRow'), icon: 'pdfTableHead' }, { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
      onMount: (box) => {
        const redraw = (td) => { const c = cells.find((x) => x.tag === Number(td.dataset.cell)); td.outerHTML = cellHtml(c); };
        box.addEventListener('click', (event) => {
          const b = event.target.closest('button[data-tt]');
          if (!b) return;
          const td = b.closest('[data-cell]');
          const s = state.get(Number(td.dataset.cell));
          if (b.dataset.tt === 'type') { s.type = s.type === 'TH' ? 'TD' : 'TH'; if (s.type === 'TD') s.scope = ''; }
          else s.scope = SCOPES[(SCOPES.indexOf(s.scope) + 1) % SCOPES.length];
          redraw(td);
        });
        box.addEventListener('change', (event) => {
          const el = event.target.closest('input[data-tt]');
          if (!el) return;
          state.get(Number(el.closest('[data-cell]').dataset.cell))[el.dataset.tt] = Math.max(1, Math.round(Number(el.value) || 1));
        });
      },
      onButton: (id, box) => {
        if (id !== 'firstRow') return true;
        // The first row as column headers.
        for (const c of table.rows[0].cells) Object.assign(state.get(c.tag), { type: 'TH', scope: 'Column' });
        for (const td of box.querySelectorAll('tr:first-child [data-cell]')) { const c = cells.find((x) => x.tag === Number(td.dataset.cell)); td.outerHTML = cellHtml(c); }
        return false;
      },
    });
    if (answer !== 'ok') return;
    const ops = cells.filter((c) => { const s = state.get(c.tag); return s.type !== c.type || s.scope !== (c.scope ?? '') || s.rowSpan !== c.rowSpan || s.colSpan !== c.colSpan; })
      .map((c) => ({ op: 'setCell', tag: c.tag, ...state.get(c.tag) }));
    if (ops.length) await changed(e, 'setCell', ops);
  }

  return {
    commands: {
      'pdf.tagAdd': C('pdf.tagAdd', 'pdfTagAdd', addTag),
      'pdf.tagDelete': C('pdf.tagDelete', 'pdfTagDelete', deleteTag, onTag),
      'pdf.tagUp': C('pdf.tagUp', 'pdfTagUp', () => moveTag('up'), onTag),
      'pdf.tagDown': C('pdf.tagDown', 'pdfTagDown', () => moveTag('down'), onTag),
      'pdf.tagIn': C('pdf.tagIn', 'pdfTagIn', () => moveTag('in'), onTag),
      'pdf.tagOut': C('pdf.tagOut', 'pdfTagOut', () => moveTag('out'), onTag),
      'pdf.readingOrder': C('pdf.readingOrder', 'pdfReadingOrder', readingOrder, { checked: () => has() && Boolean(ed().readingOrder) }),
      'pdf.tableEditor': C('pdf.tableEditor', 'pdfTableTags', tableEditor),
    },
    hooks: { tagBox, showOrder },
  };
}
