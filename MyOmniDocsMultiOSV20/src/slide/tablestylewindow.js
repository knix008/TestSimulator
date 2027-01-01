// The gallery of a presentation table's styles: the 74 built-in designs as small tables in the presentation's
// theme, grouped (no style, themed, light, medium, dark), with the parts the style shows (header row, total row …).
// In the browser a dialog in the page, on the desktop a window of its own (dialogwindow.js).
// openSlideTableStyles({ style, theme, look }) → { style, look } or null; look: { firstRow, lastRow, firstCol, lastCol, bandRows, bandCols }.
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from '../ui/winbridge.js';
import { TABLE_GROUPS, TABLE_STYLE_IDS, normalizeStyle, parseStyle, styleSampleSvg } from './tablestyles.js';

const SIZE = { width: 760, height: 620 };
/** The look parts: the gallery's letter, the table's flag. */
export const LOOK_FLAGS = [['h', 'firstRow'], ['t', 'lastRow'], ['f', 'firstCol'], ['l', 'lastCol'], ['b', 'bandRows'], ['c', 'bandCols']];

export async function openSlideTableStyles(params) {
  const result = useWindows() ? await runInWindow('slidetablestyles', params, { title: t('tbgap.styles'), ...SIZE, fixed: true }) : await renderSlideTableStyles(params);
  return result && typeof result === 'object' ? result : null;
}

/** The name of a style: "Medium 2 · Accent 3", "No style, table grid". */
export function slideStyleName(id) {
  const [family, n] = parseStyle(id);
  if (family === 'none' || family === 'grid') return t(`tbgap.family.${family}`);
  if (family === 'dark2' && n) return `${t('tbgap.family.dark2')} · ${t('tbgap.accentPair', { a: n, b: n + 1 })}`;
  return `${t(`tbgap.family.${family}`)} · ${n ? t('tbgap.accent', { n }) : t('tbgap.plain')}`;
}

export async function renderSlideTableStyles({ style = 'medium2-accent1', theme = null, look = {} } = {}) {
  let picked = normalizeStyle(style);
  const flags = { firstRow: look.firstRow !== false, lastRow: Boolean(look.lastRow), firstCol: Boolean(look.firstCol), lastCol: Boolean(look.lastCol), bandRows: look.bandRows !== false, bandCols: Boolean(look.bandCols) };
  const groupOf = (id) => TABLE_GROUPS.find(([, fams]) => fams.includes(parseStyle(id)[0]))?.[0] ?? 'medium';
  let filter = 'all';
  const shown = () => (filter === 'all' ? TABLE_STYLE_IDS : TABLE_STYLE_IDS.filter((id) => groupOf(id) === filter));
  const sample = (id) => styleSampleSvg(id, theme);
  const tile = (id) => `<button type="button" class="tbl-tile" data-style-id="${id}" aria-pressed="${id === picked}" title="${e(slideStyleName(id))}">${sample(id)}<span>${e(slideStyleName(id))}</span></button>`;
  const tiles = () => {
    const list = shown();
    if (filter !== 'all') return list.map(tile).join('');
    // All of them: a heading over each group.
    return TABLE_GROUPS.map(([g]) => `<div class="sl-tstyle-head" role="presentation">${e(t(`tbgap.group.${g}`))}</div>${list.filter((id) => groupOf(id) === g).map(tile).join('')}`).join('');
  };
  const filterIcon = { all: 'slTableStyle', plain: 'tbStyleNone', themed: 'tbStyleThemed', light: 'tbStyleLight', medium: 'tbStyleMedium', dark: 'tbStyleDark' };
  const tabs = () => ['all', ...TABLE_GROUPS.map(([g]) => g)].map((g) => `<button type="button" class="tbl-filter ${g === filter ? 'on' : ''}" data-filter="${g}" aria-pressed="${g === filter}" title="${e(t(`tbgap.group.${g}`))}">${icon(filterIcon[g])}<span>${e(t(`tbgap.group.${g}`))}</span></button>`).join('');
  const result = await openDialog({
    id: 'slidetablestyles', title: t('tbgap.styles'), icon: 'slTableStyle', width: SIZE.width, height: SIZE.height, className: 'objects-dialog sl-tstyles',
    body: `<div class="look-gallery">
        <div class="tbl-filters" role="toolbar" aria-label="${e(t('tbgap.groups'))}"></div>
        <div class="tbl-tiles" role="listbox" aria-label="${e(t('tbgap.styles'))}"></div>
        <div class="tbl-parts">${LOOK_FLAGS.map(([p]) => `<button type="button" class="tbl-part" data-part="${p}" title="${e(t(`look.${p}`))}">${icon(`look${p.toUpperCase()}`)}<span>${e(t(`look.${p}`))}</span></button>`).join('')}</div>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const marks = () => {
        for (const b of box.querySelectorAll('[data-part]')) { const on = flags[LOOK_FLAGS.find(([p]) => p === b.dataset.part)[1]]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
        for (const b of box.querySelectorAll('[data-style-id]')) { const on = b.dataset.styleId === picked; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
      };
      const draw = () => {
        box.querySelector('.tbl-filters').innerHTML = tabs();
        box.querySelector('.tbl-tiles').innerHTML = tiles();
        marks();
      };
      draw();
      box.querySelector('.tbl-tiles .on')?.scrollIntoView({ block: 'nearest' });
      box.addEventListener('click', (event) => {
        const f = event.target.closest('[data-filter]');
        const s = event.target.closest('[data-style-id]');
        const p = event.target.closest('[data-part]');
        if (f) { filter = f.dataset.filter; draw(); } else if (s) { picked = s.dataset.styleId; marks(); } else if (p) {
          const key = LOOK_FLAGS.find(([x]) => x === p.dataset.part)[1];
          flags[key] = !flags[key];
          marks();
        }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-style-id]')) box.querySelector('[data-dialog-button="ok"]').click(); });
    },
  });
  return result === 'ok' ? { style: picked, look: { ...flags } } : null;
}
