// Settings › Slide Show: pointer & ink tools (show package). Stored as settings 'showInk'
// (show/inkTools.js INK_DEFAULTS); the show starts with them and remembers changes made in it.
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { h, select, check } from './controls.js';
import { inkPrefs, PEN_SWATCHES, HL_SWATCHES, PEN_WIDTHS, HL_WIDTHS, LASER_SIZES, POINTER_SHAPES } from '../show/inkTools.js';

const set = (k, v) => settings.set('showInk', { ...(settings.get('showInk') || {}), [k]: v });

function colorRow(value, swatches, onPick, cls) {
  const box = h('div', { class: `ink-swatches ${cls}`, style: 'display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:360px' });
  const paint = (v) => { for (const b of box.querySelectorAll('button')) b.style.outline = b.dataset.color === v ? '2px solid var(--accent)' : 'none'; };
  for (const c of swatches) box.appendChild(h('button', { type: 'button', 'data-color': c, title: c, style: `width:20px;height:20px;border-radius:50%;border:1px solid #8888;background:${c};padding:0;cursor:pointer`, onclick: () => { onPick(c); paint(c); inp.value = c; } }));
  const inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#ff0000', title: t('show.customColor'), style: 'width:32px;height:22px;padding:0;border:0;background:none' });
  inp.addEventListener('change', () => { onPick(inp.value); paint(inp.value); });
  box.appendChild(inp);
  paint(value);
  return box;
}

/** Rows for the Slide Show tab; srow(label, hint, ...controls) is the dialog's row builder. */
export function showInkSettingsRows(srow) {
  const p = inkPrefs(settings);
  const opt = (list, prefix) => list.map((v) => ({ value: String(v), label: prefix ? t(`${prefix}${v}`) : `${v}` }));
  return [
    h('h4', { class: 'settings-sub', text: t('ink.set.title'), style: 'margin:14px 0 2px' }),
    srow(t('ink.set.defaultTool'), '', select(opt(['arrow', 'pen', 'highlighter', 'laser'], 'ink.tool.'), p.defaultTool, (v) => set('defaultTool', v))),
    srow(t('ink.set.penColor'), '', colorRow(p.penColor, PEN_SWATCHES, (v) => set('penColor', v), 'ink-pen-colors')),
    srow(t('ink.set.penWidth'), '', select(opt(PEN_WIDTHS).map((o) => ({ ...o, label: `${o.label} px` })), String(p.penWidth), (v) => set('penWidth', Number(v)))),
    srow(t('ink.set.hlColor'), '', colorRow(p.hlColor, HL_SWATCHES, (v) => set('hlColor', v), 'ink-hl-colors')),
    srow(t('ink.set.hlWidth'), '', select(opt(HL_WIDTHS).map((o) => ({ ...o, label: `${o.label} px` })), String(p.hlWidth), (v) => set('hlWidth', Number(v)))),
    srow(t('ink.set.hlOpacity'), '', select([0.25, 0.35, 0.45, 0.55, 0.7].map((v) => ({ value: String(v), label: `${Math.round(v * 100)} %` })), String(p.hlOpacity), (v) => set('hlOpacity', Number(v)))),
    srow(t('ink.set.laserColor'), '', colorRow(p.laserColor, ['#ff2a2a', '#00e676', '#2979ff', '#ffea00', '#ffffff'], (v) => set('laserColor', v), 'ink-laser-colors')),
    srow(t('ink.set.laserSize'), '', select(opt(LASER_SIZES).map((o) => ({ ...o, label: `${o.label} px` })), String(p.laserSize), (v) => set('laserSize', Number(v)))),
    srow(t('ink.set.laserTrail'), '', check('', p.laserTrail !== false, (v) => set('laserTrail', v))),
    srow(t('ink.set.pointer'), '', select(opt(['auto', 'visible', 'hidden'], 'show.ptr.'), p.pointer, (v) => set('pointer', v))),
    srow(t('ink.set.pointerShape'), '', select(opt(POINTER_SHAPES, 'show.shape.'), p.pointerShape, (v) => set('pointerShape', v))),
    srow(t('ink.set.keepInk'), '', select(opt(['ask', 'keep', 'discard'], 'ink.keep.'), p.keepInk, (v) => set('keepInk', v))),
  ];
}
