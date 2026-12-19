// The gallery of table styles: every design as a small table, filtered by colour, with the parts to
// show (header row, total row …). In the browser a dialog in the page, on the desktop a window of its
// own (dialogwindow.js). → { style, look } or null.
import { openDialog } from './dialog.js';
import { escapeHtml as e } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { installTableStyles, styleSample, tableStyle, ALL_TABLE_STYLES, SINGLE_STYLES, STYLE_FORMS, STYLE_COLORS, LOOK_PARTS } from '../editor/tablestyles.js';

const SIZE = { width: 720, height: 600 };
export async function openTableStyles(params) {
  const result = useWindows() ? await runInWindow('tablestyles', params, { title: t('cmd.tableStyles'), ...SIZE, fixed: true }) : await renderTableStyles(params);
  return result && typeof result === 'object' ? result : null;
}

/** The name of a style: its form and colour, or its own. */
export function styleName(id) {
  const [form, color] = id.split('-');
  return STYLE_FORMS.includes(form) && STYLE_COLORS.includes(color) ? `${t(`tableForm.${form}`)} · ${t(`tableColor.${color}`)}` : t(`tableStyle.${id}`);
}

export async function renderTableStyles({ style = '', look = 'h' } = {}) {
  installTableStyles();
  let picked = ALL_TABLE_STYLES.includes(style) ? style : 'grid';
  let parts = look.replace('-', '');
  // A design begins with the parts it is made for, until the reader chooses parts.
  let chosen = false;
  let filter = STYLE_COLORS.find((c) => picked.endsWith(`-${c}`)) ?? 'all';
  const shown = () => (filter === 'all' ? ALL_TABLE_STYLES : filter === 'basic' ? SINGLE_STYLES : STYLE_FORMS.map((f) => `${f}-${filter}`));
  const tile = (id) => `<button type="button" class="tbl-tile ${id === picked ? 'on' : ''}" data-style-id="${id}" aria-pressed="${id === picked}" title="${e(styleName(id))}">${styleSample(id, chosen || id === style ? parts || '-' : null)}<span>${e(styleName(id))}</span></button>`;
  const filterName = (c) => (c === 'all' || c === 'basic' ? t(`styles.${c}`) : t(`tableColor.${c}`));
  const tabs = () => ['all', 'basic', ...STYLE_COLORS].map((c) => `<button type="button" class="tbl-filter ${c === filter ? 'on' : ''}" data-filter="${c}" aria-pressed="${c === filter}" title="${e(filterName(c))}">${c === 'all' || c === 'basic' ? '' : `<i style="background:${tableStyle(`band-${c}`).h.fill}"></i>`}<span>${e(filterName(c))}</span></button>`).join('');
  const result = await openDialog({
    id: 'tablestyles', title: t('cmd.tableStyles'), icon: 'tableStyles', width: SIZE.width, height: SIZE.height, className: 'objects-dialog',
    body: `<div class="look-gallery">
        <div class="tbl-filters" role="toolbar" aria-label="${e(t('styles.colors'))}"></div>
        <div class="tbl-tiles" role="listbox" aria-label="${e(t('cmd.tableStyles'))}"></div>
        <div class="tbl-parts">${LOOK_PARTS.map((p) => `<button type="button" class="tbl-part" data-part="${p}" title="${e(t(`look.${p}`))}">${icon(`look${p.toUpperCase()}`)}<span>${e(t(`look.${p}`))}</span></button>`).join('')}</div>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const marks = () => {
        for (const b of box.querySelectorAll('[data-part]')) { const on = parts.includes(b.dataset.part); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
        for (const b of box.querySelectorAll('[data-style-id]')) { const on = b.dataset.styleId === picked; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
      };
      const draw = () => {
        box.querySelector('.tbl-filters').innerHTML = tabs();
        box.querySelector('.tbl-tiles').innerHTML = shown().map(tile).join('');
        marks();
      };
      draw();
      box.querySelector('.tbl-tiles .on')?.scrollIntoView({ block: 'nearest' });
      box.addEventListener('click', (event) => {
        const f = event.target.closest('[data-filter]');
        const s = event.target.closest('[data-style-id]');
        const p = event.target.closest('[data-part]');
        if (f) { filter = f.dataset.filter; draw(); } else if (s) {
          picked = s.dataset.styleId;
          if (!chosen) parts = picked === style ? look.replace('-', '') : tableStyle(picked).look ?? 'h';
          marks();
        } else if (p) { parts = parts.includes(p.dataset.part) ? parts.replace(p.dataset.part, '') : parts + p.dataset.part; chosen = true; draw(); marks(); }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-style-id]')) box.querySelector('[data-dialog-button="ok"]').click(); });
    },
  });
  return result === 'ok' ? { style: picked, look: parts } : null;
}
