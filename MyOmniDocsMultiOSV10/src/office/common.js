// Small pieces the sheet, slide and PDF editors share: colour menus, font lists, dialogs with
// custom bodies, file-type helpers.
import { showMenu } from '../ui/menu.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const SWATCHES = ['#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0', '#1f3864', '#2f5496', '#c55a11', '#538135', '#bf8f00',
  '#f2f2f2', '#fde9d9', '#fff2cc', '#e2efda', '#ddebf7', '#ede7f6', '#fce4ec', '#e0f7fa'];

/** The system colour chooser. */
export function pickColor(done, initial = '#2f5496') {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = /^#[0-9a-f]{6}$/i.test(initial ?? '') ? initial : '#2f5496';
  input.className = 'native-hidden';
  document.body.append(input);
  input.addEventListener('change', () => { done(input.value); input.remove(); });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

/** A menu of colour swatches; `none` adds "No colour" (null), `auto` adds "Automatic". */
export function swatchMenu(anchor, apply, { none = false, auto = false, current = null, theme = null } = {}) {
  const items = SWATCHES.map((color) => ({ label: color, flag: `<span class="menu-swatch" style="background:${color}"></span>`, checked: current === color ? true : undefined, run: () => apply(color) }));
  const first = [];
  // `theme`: { label, items: [{ label, color, ref }] } — theme colours, applied as apply(color, ref).
  if (theme?.items?.length) first.push({ label: theme.label, icon: 'palette', items: theme.items.map((x) => ({ label: x.label, flag: `<span class="menu-swatch" style="background:${x.color}"></span>`, run: () => apply(x.color, x.ref) })) });
  if (auto) first.push({ label: t('color.automatic'), icon: 'clear', run: () => apply(null) });
  if (none) first.push({ label: t('color.none'), icon: 'clear', run: () => apply(null) });
  showMenu([...first, ...(first.length ? ['sep'] : []), ...items, 'sep', ...eyedropperItem(apply), { label: t('color.custom'), icon: 'palette', run: () => pickColor(apply, current ?? '#2f5496') }], anchor);
}

/** "Pick from the screen" (the eyedropper): any colour shown, the page's own included; [] where the browser has none. */
export function eyedropperItem(apply) {
  if (typeof window === 'undefined' || !('EyeDropper' in window)) return [];
  return [{ label: t('color.eyedropper'), icon: 'eyedropper', run: async () => {
    const got = await new window.EyeDropper().open().catch(() => null);
    if (got?.sRGBHex) apply(got.sRGBHex.toLowerCase());
  } }];
}

/**
 * A dialog with a body of form rows; `read(box)` gives the result when OK is pressed
 * (return null from it to keep the dialog open). Resolves to the result or null.
 */
export async function bodyDialog({ title, glyph = 'edit', body, width = 520, read, onMount, ok = t('action.ok'), extraButtons = [], modeless = false }) {
  let result = null;
  const answer = await openDialog({
    id: 'office', title, icon: glyph, width, body, modeless,
    buttons: [...extraButtons, { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: ok, icon: 'check', primary: true }],
    onMount,
    onButton: (id, box) => {
      if (id !== 'ok') return true;
      result = read(box);
      return result !== null;
    },
  });
  return answer === 'ok' ? result : null;
}

export const formRow = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
export const formRows = (rows, labelCol = 150) => `<div class="form-rows" style="--label-col:${labelCol}px">${rows.join('')}</div>`;
export const opt = (value, label, current) => `<option value="${escapeHtml(value)}" ${String(value) === String(current) ? 'selected' : ''}>${escapeHtml(label)}</option>`;

/** Fonts for the font lists (the system's when known). */
const TEXT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72];
// The styles of text in a shape (it has no paragraph styles of its own): a size and bold or not.
const TEXT_STYLES = [['title', 'styles', 40, true], ['subtitle', 'quickStyle', 28, false], ['h1', 'heading', 28, true], ['p', 'paragraphMark', 18, false], ['caption', 'caption', 12, false]];

/**
 * The context menu's font, size and style lists for the text selected in a shape (presentation,
 * spreadsheet): `e` is the drawing layer, which sets them on the selection; the current one is ticked.
 */
export function textLookItems(app, e) {
  const now = e.textState?.() ?? {};
  const font = String(now.font ?? '').toLowerCase();
  const style = (size, bold) => () => { e.formatText('size', size); if (Boolean(e.textState?.().bold) !== bold) e.formatText('bold'); };
  return [
    { id: 'ctx.font', label: t('tip.font'), icon: 'font', inline: false, items: fontNames(app).map((f) => ({ label: f, checked: f.toLowerCase() === font, run: () => e.formatText('font', f) })) },
    { id: 'ctx.fontSize', label: t('tip.fontSize'), icon: 'fontSizePick', inline: false, items: TEXT_SIZES.map((n) => ({ label: String(n), checked: Math.abs(n - (now.size ?? 0)) < 0.01, run: () => e.formatText('size', n) })) },
    { id: 'ctx.style', label: t('ctx.style'), icon: 'styles', inline: false, items: TEXT_STYLES.map(([id, glyph, size, bold]) => ({ label: t(`style.${id}`), icon: glyph, checked: now.size === size && Boolean(now.bold) === bold, run: style(size, bold) })) },
  ];
}

export function fontNames(app) {
  const list = app.fonts?.() ?? [];
  return list.filter((f) => f && f !== t('font.default'));
}

/** The file kind from a name: word | sheet | slide | pdf (and picture). */
export const SHEET_EXT = ['xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'ods', 'ots', 'fods', 'csv', 'tsv', 'xml', 'dif', 'slk', 'dbf', 'prn'];
export const SLIDE_EXT = ['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppt', 'pps', 'pot', 'odp', 'otp', 'fodp'];
export const PDF_EXT = ['pdf'];
export function typeOfName(name) {
  const ext = (/\.([^.\\/]+)$/.exec(String(name ?? ''))?.[1] ?? '').toLowerCase();
  if (SHEET_EXT.includes(ext)) return 'sheet';
  if (SLIDE_EXT.includes(ext)) return 'slide';
  if (PDF_EXT.includes(ext)) return 'pdf';
  return 'word';
}
