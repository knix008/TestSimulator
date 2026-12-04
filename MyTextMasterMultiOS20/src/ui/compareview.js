// Tools › Compare: two texts side by side in a tab of the main window. Lines only on the left are red,
// only on the right green, changed pairs amber with the changed words marked. The bar has previous /
// next difference, the counts, ignore case / ignore white space, swap sides and refresh (the documents'
// current texts). A click on a line number opens that document at the line.
import { compareTexts, compareTextsWith } from '../domain/diff.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const MAX_ROWS = 60000;

/**
 * doc.compare: { left: { id?, name, text? }, right: {…}, ignoreCase, ignoreSpace }. hooks: textOf(side)
 * → the side's current text, open(side, line), notify(kind, text).
 */
export function showCompare(host, doc, hooks) {
  const c = doc.compare;
  let current = -1;
  let result = null;

  const parts = (list) => list.map((p) => (p.changed ? `<mark>${escapeHtml(p.text)}</mark>` : escapeHtml(p.text))).join('');
  const cell = (row, side) => {
    const text = row[side];
    const no = row[`${side}No`];
    if (text === null) return `<td class="cmp-no"></td><td class="cmp-text cmp-empty"></td>`;
    const body = row.kind === 'changed' ? parts(row.parts[side]) : escapeHtml(text);
    return `<td class="cmp-no" data-cmp-open="${side}" data-line="${no}">${no}</td><td class="cmp-text">${body || '&nbsp;'}</td>`;
  };

  // The line diff runs in the app process when there is one (hooks.lineDiff, Rust); otherwise here.
  let drawing = 0;
  const draw = () => {
    const options = { ignoreCase: c.ignoreCase, ignoreSpace: c.ignoreSpace };
    const [left, right] = [hooks.textOf('left'), hooks.textOf('right')];
    if (!hooks.lineDiff) { render(compareTexts(left, right, options)); return; }
    const token = ++drawing;
    compareTextsWith(hooks.lineDiff, left, right, options)
      .catch(() => compareTexts(left, right, options))
      .then((r) => { if (token === drawing && host.isConnected) render(r); });
  };

  const render = (r) => {
    result = r;
    const { rows, blocks, stats } = result;
    const same = !blocks.length;
    const shown = rows.slice(0, MAX_ROWS);
    host.innerHTML = `<div class="viewer-bar compare-bar">
        ${icon('compare')}<b class="viewer-title" title="${escapeHtml(c.left.name)} ↔ ${escapeHtml(c.right.name)}">${escapeHtml(c.left.name)} <span class="muted">↔</span> ${escapeHtml(c.right.name)}</b>
        <span class="grow"></span>
        <span class="compare-stats">${same ? `<span class="cmp-identical">${icon('check')}${escapeHtml(t('compare.same'))}</span>` : `<span class="cmp-chip changed">${escapeHtml(t('compare.changed', { n: stats.changed }))}</span><span class="cmp-chip deleted">${escapeHtml(t('compare.deleted', { n: stats.deleted }))}</span><span class="cmp-chip added">${escapeHtml(t('compare.added', { n: stats.added }))}</span>`}</span>
        <span class="tool-sep"></span>
        <button class="icon-button" data-cmp="prev" title="${escapeHtml(t('compare.prev'))} (Shift+F8)" ${same ? 'disabled' : ''}>${icon('arrowUp')}</button>
        <span class="cmp-pos" data-cmp-pos>${same ? '0 / 0' : `— / ${blocks.length}`}</span>
        <button class="icon-button" data-cmp="next" title="${escapeHtml(t('compare.next'))} (F8)" ${same ? 'disabled' : ''}>${icon('arrowDown')}</button>
        <span class="tool-sep"></span>
        <label class="cmp-option" title="${escapeHtml(t('compare.ignoreCase'))}"><input type="checkbox" data-cmp-option="ignoreCase" ${c.ignoreCase ? 'checked' : ''}/>${icon('caseUpper')}<span>${escapeHtml(t('compare.ignoreCaseShort'))}</span></label>
        <label class="cmp-option" title="${escapeHtml(t('compare.ignoreSpace'))}"><input type="checkbox" data-cmp-option="ignoreSpace" ${c.ignoreSpace ? 'checked' : ''}/>${icon('whitespace')}<span>${escapeHtml(t('compare.ignoreSpaceShort'))}</span></label>
        <button class="icon-button" data-cmp="swap" title="${escapeHtml(t('compare.swap'))}">${icon('swap')}</button>
        <button class="icon-button" data-cmp="refresh" title="${escapeHtml(t('compare.refresh'))}">${icon('refresh')}</button>
      </div>
      <div class="compare-scroll" tabindex="0"><table class="compare-table">
        <colgroup><col class="cmp-col-no"><col><col class="cmp-col-no"><col></colgroup>
        <thead><tr><th colspan="2">${icon('file')}${escapeHtml(c.left.name)}</th><th colspan="2">${icon('file')}${escapeHtml(c.right.name)}</th></tr></thead>
        <tbody>${shown.map((row, i) => `<tr class="cmp-${row.kind}" data-row="${i}">${cell(row, 'left')}${cell(row, 'right')}</tr>`).join('')}</tbody>
      </table>${rows.length > MAX_ROWS ? `<p class="panel-hint">${escapeHtml(t('compare.truncated', { n: MAX_ROWS }))}</p>` : ''}</div>`;
    current = -1;
  };

  const go = (dir) => {
    if (!result?.blocks.length) return;
    const n = result.blocks.length;
    current = current < 0 ? (dir > 0 ? 0 : n - 1) : (current + dir + n) % n;
    const row = host.querySelector(`tr[data-row="${result.blocks[current]}"]`);
    host.querySelectorAll('tr.cmp-current').forEach((r) => r.classList.remove('cmp-current'));
    // The whole block is marked.
    for (let i = result.blocks[current]; i < result.rows.length && result.rows[i].kind !== 'same'; i += 1) host.querySelector(`tr[data-row="${i}"]`)?.classList.add('cmp-current');
    row?.scrollIntoView({ block: 'center' });
    const pos = host.querySelector('[data-cmp-pos]');
    if (pos) pos.textContent = `${current + 1} / ${n}`;
  };

  host.onclick = (event) => {
    const action = event.target.closest('[data-cmp]')?.dataset.cmp;
    if (action === 'next') go(1);
    else if (action === 'prev') go(-1);
    else if (action === 'refresh') draw();
    else if (action === 'swap') { [c.left, c.right] = [c.right, c.left]; draw(); }
    const open = event.target.closest('[data-cmp-open]');
    if (open) hooks.open(open.dataset.cmpOpen, Number(open.dataset.line));
  };
  host.onchange = (event) => {
    const option = event.target.dataset.cmpOption;
    if (option) { c[option] = event.target.checked; draw(); }
  };
  host.onkeydown = (event) => {
    if (event.key === 'F8') { event.preventDefault(); go(event.shiftKey ? -1 : 1); }
  };
  draw();
  if (result.blocks.length) go(1);
  return { focus: () => host.querySelector('.compare-scroll')?.focus(), next: () => go(1), prev: () => go(-1), refresh: draw, result: () => result };
}
