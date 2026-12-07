// The Tabs dialog (Format → Tabs…): the tab stops of the selected paragraphs. Each stop has a
// position (in the unit of the settings), an alignment and a leader; stops can be added, removed or
// all cleared. In the browser it is an in-page dialog, on the desktop a window of its own
// (dialogwindow.js): it only gets the stops and the unit and gives the new stops back.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { openDialog } from './dialog.js';
import { KINDS, LEADERS, DEFAULT_STOP } from '../editor/tabs.js';

/** Points per unit. */
const PER = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };
const STEP = { mm: 0.5, cm: 0.05, in: 0.0625, pt: 1 };

const show = (pt, unit) => Math.round((pt / (PER[unit] ?? PER.mm)) * 100) / 100;

/** → the new stops ([{ pos (pt), kind, leader }]) or null when cancelled. */
export async function renderTabs({ tabs = [], unit = 'mm' }) {
  let rows = tabs.map((tab) => ({ ...tab }));
  const per = PER[unit] ?? PER.mm;
  const row = (tab, i) => `<tr data-tab-row="${i}">
      <td><span class="tabs-pos"><input type="number" data-tab-pos min="0" max="${show(1500, unit)}" step="${STEP[unit] ?? 0.5}" value="${show(tab.pos, unit)}" aria-label="${escapeHtml(t('tabs.position'))}"/><span class="unit">${escapeHtml(unit)}</span></span></td>
      <td><select data-tab-kind aria-label="${escapeHtml(t('tabs.alignment'))}">${KINDS.map((k) => `<option value="${k}" ${tab.kind === k ? 'selected' : ''}>${escapeHtml(t(`tabs.kind.${k}`))}</option>`).join('')}</select></td>
      <td><select data-tab-leader aria-label="${escapeHtml(t('tabs.leader'))}">${LEADERS.map((l) => `<option value="${l}" ${tab.leader === l ? 'selected' : ''}>${escapeHtml(t(`tabs.leader.${l || 'none'}`))}</option>`).join('')}</select></td>
      <td><button type="button" class="icon-button" data-tab-remove="${i}" title="${escapeHtml(t('tabs.remove'))}" aria-label="${escapeHtml(t('tabs.remove'))}">${icon('trash')}</button></td>
    </tr>`;
  const table = () => rows.length
    ? `<table class="tabs-table"><thead><tr><th>${escapeHtml(t('tabs.position'))}</th><th>${escapeHtml(t('tabs.alignment'))}</th><th>${escapeHtml(t('tabs.leader'))}</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table>`
    : `<p class="tabs-empty muted">${escapeHtml(t('tabs.none'))}</p>`;
  // The values typed so far (before the rows are drawn again).
  const read = (box) => {
    for (const tr of box.querySelectorAll('[data-tab-row]')) {
      const tab = rows[Number(tr.dataset.tabRow)];
      const pos = Number(tr.querySelector('[data-tab-pos]').value);
      if (Number.isFinite(pos) && pos >= 0) tab.pos = Math.round(pos * per * 10) / 10;
      tab.kind = tr.querySelector('[data-tab-kind]').value;
      tab.leader = tr.querySelector('[data-tab-leader]').value;
    }
  };
  const redraw = (box, focusLast = false) => {
    box.querySelector('.tabs-list').innerHTML = table();
    if (focusLast) box.querySelector('[data-tab-row]:last-child [data-tab-pos]')?.select();
  };
  let result = null;
  const answer = await openDialog({
    id: 'tabs', title: t('tabs.title'), icon: 'tabStops', width: 560,
    body: `<div class="tabs-dialog">
        <div class="tabs-list">${table()}</div>
        <div class="tabs-actions">
          <button type="button" class="button" data-tab-add>${icon('plus')}<span>${escapeHtml(t('tabs.add'))}</span></button>
          <button type="button" class="button" data-tab-clear>${icon('clearFormat')}<span>${escapeHtml(t('tabs.clear'))}</span></button>
        </div>
        <p class="muted tabs-note">${icon('info')}<span>${escapeHtml(t('tabs.note', { n: show(DEFAULT_STOP, unit), unit }))}</span></p>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      box.addEventListener('click', (event) => {
        if (event.target.closest('[data-tab-add]')) {
          read(box);
          const last = rows.length ? Math.max(...rows.map((r) => r.pos)) : 0;
          rows.push({ pos: Math.round((last + DEFAULT_STOP * 2) * 10) / 10, kind: 'left', leader: '' });
          redraw(box, true);
        } else if (event.target.closest('[data-tab-clear]')) {
          rows = [];
          redraw(box);
        } else {
          const remove = event.target.closest('[data-tab-remove]');
          if (remove) { read(box); rows.splice(Number(remove.dataset.tabRemove), 1); redraw(box); }
        }
      });
    },
    onButton: (id, box) => {
      if (id === 'ok') {
        read(box);
        // One stop per position.
        const seen = new Set();
        result = rows.filter((r) => { const key = Math.round(r.pos * 10); if (seen.has(key)) return false; seen.add(key); return true; }).sort((a, b) => a.pos - b.pos);
      }
      return true;
    },
  });
  return answer === 'ok' ? result : null;
}
